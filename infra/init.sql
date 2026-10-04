-- SeoGeo Agent 初始化脚本（容器首次启动自动执行）
-- 兼容手动执行：psql -h localhost -p 5433 -U postgres -d seogeo -f infra/init.sql
-- 幂等：全部使用 IF NOT EXISTS

-- pgvector 不是硬依赖:装了就用向量索引,没装就走 JSONB 存向量 + Python 侧算相似度
-- (documents 表在下面按扩展是否存在二选一建表)。
-- 这里必须吞掉异常:否则在一台没装 pgvector 的 Postgres 上,整个初始化脚本会直接中断,
-- 连 CREATE TABLE 都执行不到(CI 里用纯 postgres 镜像时就会踩到)。
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS vector;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pgvector 不可用,退化为 JSONB 向量存储:%', SQLERRM;
END $$;

-- 项目/站点
CREATE TABLE IF NOT EXISTS projects (
    id          BIGSERIAL PRIMARY KEY,
    name        VARCHAR(255) NOT NULL,
    domain      VARCHAR(255),
    language    VARCHAR(16)  DEFAULT 'en',
    created_at  TIMESTAMPTZ  DEFAULT now()
);

-- 关键词
CREATE TABLE IF NOT EXISTS keywords (
    id                  BIGSERIAL PRIMARY KEY,
    project_id          BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    keyword             VARCHAR(500) NOT NULL,
    search_volume       BIGINT DEFAULT 0,
    kd_score            INT DEFAULT 0,
    intent              VARCHAR(32),               -- informational | navigational | transactional | commercial
    cluster_id          BIGINT,
    cluster_name        VARCHAR(255),              -- 向量聚类的代表词/簇名
    cluster_similarity  DOUBLE PRECISION,          -- 该词与簇质心的余弦相似度
    priority_score      INT DEFAULT 0,
    source              VARCHAR(16) DEFAULT 'model', -- serp(有真实 SERP 依据) | model(纯模型估算,PRD 7.1)
    status              VARCHAR(32) DEFAULT 'draft', -- draft | researching | used | archived
    created_at          TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_keywords_project ON keywords(project_id);
-- 兼容已存在的旧表：幂等补齐新列
ALTER TABLE keywords ADD COLUMN IF NOT EXISTS cluster_name VARCHAR(255);
ALTER TABLE keywords ADD COLUMN IF NOT EXISTS cluster_similarity DOUBLE PRECISION;
ALTER TABLE keywords ADD COLUMN IF NOT EXISTS source VARCHAR(16) DEFAULT 'model';
-- SERP 依据词:source='serp' 时的证据(命中了真实搜索结果的哪些词),NULL/空 = 纯模型估算
ALTER TABLE keywords ADD COLUMN IF NOT EXISTS grounded_terms JSONB;

-- 文章
CREATE TABLE IF NOT EXISTS articles (
    id              BIGSERIAL PRIMARY KEY,
    project_id      BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    keyword_id      BIGINT REFERENCES keywords(id) ON DELETE SET NULL,
    title           VARCHAR(500),
    content_html    TEXT,
    outline_json    JSONB,
    status          VARCHAR(32) DEFAULT 'draft', -- draft | in_review | approved | rejected | published
    model_provider  VARCHAR(32),
    model_name      VARCHAR(128),
    confidence      NUMERIC(5,2),              -- 低可信度标记（RAG 为空时降级）
    seo_score       INT,                       -- 生成后自动 SEO 自检分
    review_notes    TEXT,                      -- 审核意见（驳回原因等）
    reviewed_at     TIMESTAMPTZ,
    published_url   VARCHAR(2048),
    published_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_articles_project ON articles(project_id);

-- 兼容已存在的旧表：幂等补齐新列
ALTER TABLE articles ADD COLUMN IF NOT EXISTS seo_score       INT;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS review_notes    TEXT;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS reviewed_at     TIMESTAMPTZ;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS published_url   VARCHAR(2048);
ALTER TABLE articles ADD COLUMN IF NOT EXISTS published_at    TIMESTAMPTZ;

-- 审计报告
CREATE TABLE IF NOT EXISTS audit_reports (
    id          BIGSERIAL PRIMARY KEY,
    project_id  BIGINT REFERENCES projects(id) ON DELETE CASCADE,
    url         VARCHAR(2048),
    audit_type  VARCHAR(32) DEFAULT 'page',
    result_json JSONB,
    score       INT DEFAULT 0,
    created_at  TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_reports(project_id);

-- RAG 文档分块（pgvector 就绪时启用 embedding_vec；否则降级为 JSONB 向量 + numpy 检索）
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    CREATE TABLE IF NOT EXISTS documents (
          id            BIGSERIAL PRIMARY KEY,
          project_id    BIGINT REFERENCES projects(id) ON DELETE CASCADE,
          source_url    VARCHAR(2048),
          content_chunk TEXT,
          embedding     JSONB,
          embedding_vec vector(768),
          embed_model   VARCHAR(128),
          metadata_json JSONB,
          created_at    TIMESTAMPTZ DEFAULT now()
    );
  ELSE
    CREATE TABLE IF NOT EXISTS documents (
          id            BIGSERIAL PRIMARY KEY,
          project_id    BIGINT REFERENCES projects(id) ON DELETE CASCADE,
          source_url    VARCHAR(2048),
          content_chunk TEXT,
          embedding     JSONB,
          embed_model   VARCHAR(128),
          metadata_json JSONB,
          created_at    TIMESTAMPTZ DEFAULT now()
    );
  END IF;
END $$;

-- 记录分块是用哪个嵌入模型算出来的。不记的话,换一次 embed 模型,新旧向量就处在
-- 不同空间,而检索照样把它们混在一起算余弦相似度 —— 排序变得毫无意义,却毫无迹象。
-- 检索侧据此只取当前模型的分块(其他模型的条数会作为诊断信息回传)。
ALTER TABLE documents ADD COLUMN IF NOT EXISTS embed_model VARCHAR(128);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    CREATE INDEX IF NOT EXISTS idx_documents_project ON documents USING hnsw (embedding_vec vector_cosine_ops);
  END IF;
END $$;

-- AI 任务（可观测性：阶段状态 + 失败原因）
CREATE TABLE IF NOT EXISTS ai_tasks (
    id              BIGSERIAL PRIMARY KEY,
    task_type       VARCHAR(64) NOT NULL,       -- keyword_research | rag_index | outline_generate | article_generate | page_audit
    status          VARCHAR(32) DEFAULT 'pending', -- pending | running | completed | failed
    stage           VARCHAR(64),
    input_json      JSONB,
    output_json     JSONB,
    error_message   TEXT,
    trace_id        VARCHAR(64),
    model_provider  VARCHAR(32),
    model_name      VARCHAR(128),
    duration_ms     INT,
    fallback_count  INT NOT NULL DEFAULT 0,   -- PRD 11: 模型回退次数(Ollama→外部 Provider)
    created_at      TIMESTAMPTZ DEFAULT now(),
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_tasks_status ON ai_tasks(status);
ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS fallback_count INT NOT NULL DEFAULT 0;

-- 模型配置中心（不硬编码模型参数）
CREATE TABLE IF NOT EXISTS model_configs (
    id           BIGSERIAL PRIMARY KEY,
    provider     VARCHAR(32) NOT NULL,          -- ollama | openrouter | openai ...
    model_name   VARCHAR(128) NOT NULL,
    base_url     VARCHAR(512),
    api_key      VARCHAR(512),
    capability   VARCHAR(32) DEFAULT 'chat',    -- chat | embed
    temperature  NUMERIC(4,2) DEFAULT 0.7,
    max_tokens   INT DEFAULT 2048,
    is_default   BOOLEAN DEFAULT false,
    is_active    BOOLEAN DEFAULT true,
    created_at   TIMESTAMPTZ DEFAULT now(),
    UNIQUE(provider, model_name)
);

-- 种子：Ollama 生成 + 向量模型（模型可稍后再 pull）
-- 第二个 chat 模型是多模型对比(PRD 7.2)的前提:没有两条启用记录,对比面板直接不可用
INSERT INTO model_configs (provider, model_name, base_url, capability, temperature, max_tokens, is_default, is_active)
VALUES
    ('ollama', 'qwen3.5:0.8b',      'http://localhost:11434', 'chat',  0.7, 2048, true,  true),
    ('ollama', 'llama3.2:1b',       'http://localhost:11434', 'chat',  0.7, 2048, false, true),
    ('ollama', 'nomic-embed-text','http://localhost:11434', 'embed', 0.0, 512,  false, true)
ON CONFLICT (provider, model_name) DO NOTHING;

CREATE TABLE IF NOT EXISTS backlinks (
      id                BIGSERIAL PRIMARY KEY,
      project_id        BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_url        VARCHAR(2048) NOT NULL,
      target_url        VARCHAR(2048) NOT NULL,
      referring_domain  VARCHAR(255),
      anchor_text       TEXT,
      status            VARCHAR(32) DEFAULT 'live',  -- live | nofollow | pending | lost
      first_seen_at     TIMESTAMPTZ DEFAULT now(),
      last_seen_at      TIMESTAMPTZ DEFAULT now(),
      notes             TEXT,
      last_checked_at   TIMESTAMPTZ,
      check_result      VARCHAR(32),  -- found | not_found | fetch_failed
      created_at        TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_backlinks_project ON backlinks(project_id);
CREATE INDEX IF NOT EXISTS idx_backlinks_status  ON backlinks(status);
ALTER TABLE backlinks ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;
ALTER TABLE backlinks ADD COLUMN IF NOT EXISTS check_result    VARCHAR(32);

ALTER TABLE audit_reports ADD COLUMN IF NOT EXISTS geo_score INT;

-- 竞品分析（抓取竞品页面 → 结构指标快照 → 与自有页面做内容缺口对比）
CREATE TABLE IF NOT EXISTS competitors (
    id               BIGSERIAL PRIMARY KEY,
    project_id       BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    url              VARCHAR(2048) NOT NULL,
    domain           VARCHAR(255),
    label            VARCHAR(255),
    status           VARCHAR(32) DEFAULT 'pending',  -- pending | analyzed | failed
    seo_score        INT,
    geo_score        INT,
    word_count       INT,
    h2_count         INT,
    result_json      JSONB,      -- 结构指标快照(标题层级/媒体/结构化数据/关键词频次等)
    error_message    TEXT,
    last_analyzed_at TIMESTAMPTZ,
    created_at       TIMESTAMPTZ DEFAULT now(),
    UNIQUE (project_id, url)
);
CREATE INDEX IF NOT EXISTS idx_competitors_project ON competitors(project_id);

  -- AI 引用监控（GEO 可见性：被 Perplexity / ChatGPT Search 等引用的记录）
CREATE TABLE IF NOT EXISTS citations (
      id          BIGSERIAL PRIMARY KEY,
      project_id  BIGINT REFERENCES projects(id) ON DELETE CASCADE,
      source      VARCHAR(32) NOT NULL,          -- perplexity | chatgpt | gemini | other
      query       TEXT NOT NULL,
      cited_url   VARCHAR(2048),
      snippet     TEXT,
      status      VARCHAR(32) DEFAULT 'visible', -- visible | missing
      found_at    TIMESTAMPTZ DEFAULT now(),
      created_at  TIMESTAMPTZ DEFAULT now()
  );
CREATE INDEX IF NOT EXISTS idx_citations_project ON citations(project_id);

-- 异步任务队列(PRD 4/8/11):ai_tasks 兼作队列的任务账本,Redis 只承载待执行 id 与进度事件
-- status 全量取值: queued | running | completed | failed | pending_review | canceled
ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS progress    INT NOT NULL DEFAULT 0;
ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS stages_json JSONB;   -- [{stage, at, progress, durationMs}]
ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS attempts    INT NOT NULL DEFAULT 0;
ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS updated_at  TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_ai_tasks_created ON ai_tasks(created_at DESC);

-- 人工改写留痕(PRD 2.2「人工修改比例」以正文段落改写比例衡量,需要事件级数据)
-- kind: stage_regen(章节重写,可定位段落) | manual_html(整篇正文提交) | status_reject(审核驳回)
CREATE TABLE IF NOT EXISTS article_revisions (
    id         BIGSERIAL PRIMARY KEY,
    article_id BIGINT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    project_id BIGINT,
    kind       VARCHAR(32) NOT NULL,
    stage_key  VARCHAR(128),
    source     VARCHAR(16) DEFAULT 'human',
    notes      TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_article_revisions_article ON article_revisions(article_id);
CREATE INDEX IF NOT EXISTS idx_article_revisions_project ON article_revisions(project_id);

-- 用户与会话(PRD 5.1 NestJS 承担用户/权限;§11 安全:替换共享静态令牌)
-- password_hash 是 scrypt 派生值(scrypt$N$r$p$salt$hash),不可逆;
-- sessions 只存 token 的 sha256,库泄露也无法直接冒用登录态。
CREATE TABLE IF NOT EXISTS users (
    id            BIGSERIAL PRIMARY KEY,
    email         VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    display_name  VARCHAR(128),
    role          VARCHAR(16) NOT NULL DEFAULT 'member',  -- admin | member
    is_active     BOOLEAN NOT NULL DEFAULT true,
    last_login_at TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
    id           BIGSERIAL PRIMARY KEY,
    user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash   VARCHAR(64) NOT NULL UNIQUE,
    expires_at   TIMESTAMPTZ NOT NULL,
    revoked_at   TIMESTAMPTZ,
    last_seen_at TIMESTAMPTZ,
    ip           VARCHAR(64),
    user_agent   VARCHAR(255),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- 项目级权限(ACL):PRD 1.1「为多租户 SaaS 预留架构空间」
-- 全局 admin 不受项目限制;member 只能访问自己所属的项目。
ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_id BIGINT REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS project_members (
    id         BIGSERIAL PRIMARY KEY,
    project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role       VARCHAR(16) NOT NULL DEFAULT 'editor',  -- owner | editor | viewer
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);
CREATE INDEX IF NOT EXISTS idx_project_members_project ON project_members(project_id);

-- 迁移:既有项目(建 ACL 之前创建)归属第一个管理员,避免升级后无人可见
UPDATE projects
   SET owner_id = (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1)
 WHERE owner_id IS NULL
   AND EXISTS (SELECT 1 FROM users WHERE role = 'admin');

-- CMS 发布对接(PRD v2.0):站点配置放库(理由同 model_configs,不硬编码),
-- secret_cipher 是加密后的应用密码/令牌(见 common/secret-box.ts),接口不回传。
CREATE TABLE IF NOT EXISTS cms_sites (
    id             BIGSERIAL PRIMARY KEY,
    project_id     BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name           VARCHAR(128) NOT NULL,
    kind           VARCHAR(32) NOT NULL,            -- wordpress | webhook | internal
    base_url       VARCHAR(512),
    username       VARCHAR(255),
    secret_cipher  VARCHAR(2048),
    default_status VARCHAR(16) NOT NULL DEFAULT 'draft',  -- draft | publish
    is_active      BOOLEAN NOT NULL DEFAULT true,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, name)
);
CREATE INDEX IF NOT EXISTS idx_cms_sites_project ON cms_sites(project_id);

-- 发布审计:每次尝试都留痕(PRD 11 可观测性)
CREATE TABLE IF NOT EXISTS cms_publish_records (
    id            BIGSERIAL PRIMARY KEY,
    project_id    BIGINT NOT NULL,
    article_id    BIGINT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    site_id       BIGINT REFERENCES cms_sites(id) ON DELETE SET NULL,
    site_kind     VARCHAR(32) NOT NULL,
    remote_id     VARCHAR(128),
    remote_url    VARCHAR(2048),
    status        VARCHAR(32) NOT NULL,             -- success | failed
    error_message TEXT,
    duration_ms   INT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cms_records_article ON cms_publish_records(article_id);
CREATE INDEX IF NOT EXISTS idx_cms_records_project ON cms_publish_records(project_id);

-- ============================================================
-- 内容可信度与 AI 合规标记(PRD 8.1 低可信度标记 + PRD 11 合规「AI 辅助标记」)
-- ============================================================
-- confidence 列早已存在但一直是死列(没有任何代码写入),这里补上配套字段:
-- 生成侧写入置信度与原因,发布侧记录"对外的披露方式"。
ALTER TABLE articles ADD COLUMN IF NOT EXISTS ai_generated       BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS ai_disclosure      VARCHAR(16);   -- none | meta | jsonld | visible
ALTER TABLE articles ADD COLUMN IF NOT EXISTS ai_marked_at       TIMESTAMPTZ;   -- 最近一次注入披露标记的时间
ALTER TABLE articles ADD COLUMN IF NOT EXISTS confidence_reasons JSONB;         -- [{code, detail, penalty}]
-- 人工修正留痕:谁在什么时候动过可信度(审核通过/人工改写自动记,手工设定必填说明)
ALTER TABLE articles ADD COLUMN IF NOT EXISTS confidence_adjusted_at TIMESTAMPTZ;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS confidence_adjusted_by VARCHAR(255);

-- 站点级披露策略:默认 meta(机器可读、不影响页面渲染),可显式关掉
ALTER TABLE cms_sites ADD COLUMN IF NOT EXISTS ai_disclosure VARCHAR(16) NOT NULL DEFAULT 'meta';

-- 发布审计:记录本次实际注入的披露方式,便于事后核对"发出去的到底是什么"
ALTER TABLE cms_publish_records ADD COLUMN IF NOT EXISTS disclosure VARCHAR(16);

-- ============================================================
-- CMS 分类/标签与媒体上传
-- ============================================================
-- 本次发布带出去的分类/标签(term 名 + 远端 id)与特色图 id:
-- 用户核对的是"对方站点上到底挂了什么",所以按远端回执留痕,而不是记我们的请求参数。
ALTER TABLE cms_publish_records ADD COLUMN IF NOT EXISTS terms_json JSONB;
ALTER TABLE cms_publish_records ADD COLUMN IF NOT EXISTS featured_media_id VARCHAR(128);

-- 已导入远端媒体库的图片。
-- 为什么要落库去重:封面图是同一个 URL,而"发布"会被重复执行(重发草稿、改完再发、
-- 多站点各发一次)。没有这张表,每发一次就往对方媒体库里塞一张同样的图 ——
-- 对方管理员看到的是几十张重复图片。
CREATE TABLE IF NOT EXISTS cms_media (
    id            BIGSERIAL PRIMARY KEY,
    project_id    BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    site_id       BIGINT NOT NULL REFERENCES cms_sites(id) ON DELETE CASCADE,
    source_url    VARCHAR(2048) NOT NULL,      -- 我们抓取并上传的那张图的来源
    remote_id     VARCHAR(128),                -- wordpress: /wp/v2/media/<id>
    remote_url    VARCHAR(2048),
    filename      VARCHAR(255),
    content_type  VARCHAR(128),                -- 按 magic bytes 判定后的真实类型
    bytes         INT,
    alt_text      VARCHAR(512),                -- 图片 alt 缺失是站内审计的扣分项,导入时补
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (site_id, source_url)
);
CREATE INDEX IF NOT EXISTS idx_cms_media_site ON cms_media(site_id);
CREATE INDEX IF NOT EXISTS idx_cms_media_project ON cms_media(project_id);

-- 回填:站内公开页(/blog/:id)现在会在渲染时按 ai_generated 注入 meta 披露标记,
-- 所以「此前已发布的 AI 文章」其对外页面当场就带上了标记 —— 把这些文章补记为
-- 已披露(meta),否则报表的披露覆盖率会把它们误判成"从未带披露发布"。
-- 只动站内地址的老文章;外部发布一律以 cms_publish_records 为准,不在这里猜。
UPDATE articles
   SET ai_disclosure = 'meta',
       ai_marked_at  = COALESCE(ai_marked_at, now())
 WHERE ai_generated = true
   AND published_at IS NOT NULL
   AND (ai_disclosure IS NULL OR ai_disclosure = 'none')
   AND published_url LIKE '%/blog/%';




