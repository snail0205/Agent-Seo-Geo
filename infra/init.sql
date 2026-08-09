-- SeoGeo Agent 初始化脚本（容器首次启动自动执行）
-- 兼容手动执行：psql -h localhost -p 5433 -U postgres -d seogeo -f infra/init.sql
-- 幂等：全部使用 IF NOT EXISTS

CREATE EXTENSION IF NOT EXISTS vector;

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
    id              BIGSERIAL PRIMARY KEY,
    project_id      BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    keyword         VARCHAR(500) NOT NULL,
    search_volume   BIGINT DEFAULT 0,
    kd_score        INT DEFAULT 0,
    intent          VARCHAR(32),               -- informational | navigational | transactional | commercial
    cluster_id      BIGINT,
    priority_score  INT DEFAULT 0,
    status          VARCHAR(32) DEFAULT 'draft', -- draft | researching | used | archived
    created_at      TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_keywords_project ON keywords(project_id);

-- 文章
CREATE TABLE IF NOT EXISTS articles (
    id              BIGSERIAL PRIMARY KEY,
    project_id      BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    keyword_id      BIGINT REFERENCES keywords(id) ON DELETE SET NULL,
    title           VARCHAR(500),
    content_html    TEXT,
    outline_json    JSONB,
    status          VARCHAR(32) DEFAULT 'draft', -- draft | generating | ready | published
    model_provider  VARCHAR(32),
    model_name      VARCHAR(128),
    confidence      NUMERIC(5,2),              -- 低可信度标记（RAG 为空时降级）
    created_at      TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_articles_project ON articles(project_id);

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

-- RAG 文档分块（pgvector 就绪；未生效时 AI 服务用 numpy 兜底检索）
CREATE TABLE IF NOT EXISTS documents (
    id            BIGSERIAL PRIMARY KEY,
    project_id    BIGINT REFERENCES projects(id) ON DELETE CASCADE,
    source_url    VARCHAR(2048),
    content_chunk TEXT,
    embedding     JSONB,                        -- 兜底：存 [0.1, -0.2, ...] JSON 数组
    -- 迁移 pgvector 时启用以下列：
    -- embedding_vec vector(768),
    metadata_json JSONB,
    created_at    TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_documents_project ON documents(project_id);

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
    created_at      TIMESTAMPTZ DEFAULT now(),
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_tasks_status ON ai_tasks(status);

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
INSERT INTO model_configs (provider, model_name, base_url, capability, temperature, max_tokens, is_default, is_active)
VALUES
    ('ollama', 'qwen2.5:3b',      'http://localhost:11434', 'chat',  0.7, 2048, true,  true),
    ('ollama', 'nomic-embed-text','http://localhost:11434', 'embed', 0.0, 512,  false, true)
ON CONFLICT (provider, model_name) DO NOTHING;
