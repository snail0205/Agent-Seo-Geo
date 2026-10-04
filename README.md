# SeoGeo Agent

面向独立站运营者与 SEO 团队的智能工作台:关键词研究 → RAG 增强写作 → 站内审计 → 外链运营 → 数据监控,
同时覆盖 GEO(面向生成式搜索入口的内容可见性)场景。

需求与技术选型见 [`PRD_v2_ollama_fastapi.md`](./PRD_v2_ollama_fastapi.md)。

---

## 1. 架构与端口

```
浏览器
  │
  ▼
frontend (nginx :5200)  ── 静态托管 + /api、/blog 反代
  │
  ▼
nestjs-api (:3000)      ── 业务主干:BFF、用户/权限、项目 ACL、任务编排、CMS 发布
  │  ├── PostgreSQL (:5433)  ── 业务数据 + pgvector 向量索引
  │  ├── Redis (:6380)       ── 异步任务队列 + 进度事件
  │  └── ai-service (:8000)  ── AI 编排:模型路由、RAG、审计、SERP
  │         ├── Ollama (:11434)  ── 本地推理(Chat / Embedding)
  │         └── 外部 Provider    ── Ollama 不可用时的兜底(PRD 8.3)
  ├── worker (无端口)        ── 消费 Redis 队列,长任务不占 API 请求线程
  └── searxng (:8888)        ── 自建 SERP 数据源
```

| 服务 | 宿主机端口 | 说明 |
|---|---|---|
| frontend | 5200 | nginx,前端唯一入口 |
| nestjs-api | 3000 | 业务 API(BFF) |
| ai-service | 8000 | 内部服务,**不应直接对外** |
| worker | — | 无 HTTP,按 `WORKER_CONCURRENCY` 起并发槽 |
| postgres | 5433 | 避开原生 PostgreSQL 的 5432 |
| redis | 6380 | 避开原生 Redis 的 6379 |
| ollama | 11434 | 模型推理 |
| searxng | 8888 | 避开已占用的 8080 |

---

## 2. 快速开始

```bash
# 1. 准备环境变量(所有密钥都在这里,仓库不含任何真实凭据)
cp .env.example .env
#    至少填 SECRET_KEY(凭据加密密钥,缺失时写入路径会 fail-closed)
#    首次启动前可填 BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD,或走登录页的「首次初始化」

# 2. 起依赖与全部服务
docker compose up -d --build

# 3. 拉一个本地模型(首次需要)
docker compose exec ollama ollama pull qwen3.5:0.8b
docker compose exec ollama ollama pull nomic-embed-text

# 4. 打开 http://localhost:5200
```

`docker compose up` 的顺序由 healthcheck 保证:postgres → ollama → ai-service → nestjs-api → frontend。
`worker` 可用 `docker compose up -d --scale worker=3` 独立扩容(不需要手改 `WORKER_ID`,见第 5 节)。

### 本地开发(不用容器跑应用)

```bash
docker compose up -d postgres redis ollama searxng   # 只起依赖
cd nestjs-api && npm ci && npm run start:dev          # :3000
cd frontend  && npm ci && npm run dev                 # :5600(代理 /api → :3000)
cd ai-service && python -m venv .venv && .venv/Scripts/pip install -r requirements.txt
cd ai-service && .venv/Scripts/python -m uvicorn app.main:app --reload   # :8000
```

---

## 3. 测试与校验

**单元测试**(无需任何外部服务):

```bash
npm test                 # 后端(Node 内置 test runner)+ Python(unittest)
npm run test:unit        # 只跑后端
npm run test:py          # 只跑 Python
```

覆盖的都是"端到端校验覆盖不到、但一旦坏了后果很重"的纯逻辑:公开页 HTML 消毒与安全头、
抓取出站白名单(SSRF)与重定向逐跳校验。

**端到端校验**:入口统一是 `scripts/ci-local.mjs`,本地与 CI 跑的是同一套。

```bash
npm run ci                # 构建 + 默认端到端校验(PG/Redis 必须已起,AI 服务用桩)
npm run ci:ui             # 追加无头 Chrome 点击校验(需要 Chrome,可用 CHROME_PATH 指定)
npm run ci:full           # 追加可选链路:抓取合规 / 真实 SERP / nginx 入口扩容
```

单独跑某一项:

| 命令 | 守住什么 |
|---|---|
| `npm run verify:ai-marking` | 内容可信度与 AI 披露标记(PRD 8.1 / 11 合规) |
| `npm run verify:async-longtasks` | 长任务异步化:入队 → 进度 → 产物回读 |
| `npm run verify:async-coverage` | 异步覆盖面:白名单 ⇄ handler 一致性、业务入口是否真的走了异步 |
| `npm run verify:queue` | 队列并发实测:同一任务不被重复消费(用 mock 源站的请求计数取证) |
| `npm run verify:review-gate` | 人工审核门:状态机、留痕、任务收尾 |
| `npm run verify:secrets` | 密钥安全:密文落库、不回传、跨语言解密、存量明文迁移 |
| `npm run verify:crawl` | 抓取合规:robots 拒绝/放行/缓存、按源限速、UA、跨进程限速、出站白名单(SSRF)与重定向逐跳校验(要真 ai-service) |
| `npm run verify:multi-instance` | 多实例与故障转移 |
| `npm run verify:lb` | nginx 入口扩容:上游轮询、会话跨上游、SSE 不被缓冲 |
| `npm run verify:wordpress` | 真实 WordPress:发布 → 回读、分类/标签创建与复用、媒体导入/去重/特色图 |
| `npm run verify:serp` | 真实 SERP 链路(SearXNG → ai-service → BFF) |
| `npm run kpi` | PRD 2.2 六项成功指标取数(加 `--fail-on-miss` 可当门禁) |
| `npm run bench:expand` | 关键词扩展耗时基准 |

抓取相关的两份"共享判定表"放在 `infra/`:robots 通配符语义(`robots-vectors.json`)与出站
地址白名单(`ssrf-vectors.json`),由 NestJS 与 Python **两侧的单元测试读同一份文件** —— 抓取
发生在两侧(RAG 入库在 Python,站内审计/外链/媒体导入在 NestJS),规则漂移等于没规则。
网段表这类"漏一段没人想到"的风险,靠 `node scripts/ssrf-parity-probe.mjs [采样数]` 把 Node
与 Python 的判定逐条对撞(边界地址 + 随机采样),不一致会直接报出来。

没有 Ollama / GPU 时可用桩:`npm run stub:ai`(AI 服务桩)与 `npm run stub:ollama`(嵌入桩,
只返回确定性伪向量,抓取合规校验靠它在无 GPU 的 CI runner 上跑通)。

---

## 4. 目录结构

```
nestjs-api/        业务主干(NestJS + TypeORM)
  src/common/      队列、HTTP 信封与 trace、抓取合规、密钥盒、AI 客户端、HTML 消毒
  src/modules/     projects(ACL) / articles / keywords / audits / cms / reports / …
  src/worker/      异步任务消费者
  test/            单元测试(跑在编译产物上)
ai-service/        AI 编排(FastAPI)
  app/             model_router / rag_service / content_service / audit_service / crawl_policy
  tests/           单元测试
frontend/          React 19 + Vite + Tailwind + Recharts(路由级懒加载)
infra/             init.sql、nginx 配置、SearXNG 配置、WordPress 联调脚本
scripts/           ci-local.mjs(流水线入口)+ verify-*(取证式校验)+ 桩服务
```

### 关于数据库 schema

`infra/init.sql` 是**幂等**的(全部 `IF NOT EXISTS`),既用于容器首次初始化,也用于存量库升级:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f infra/init.sql
```

⚠️ `docker-entrypoint-initdb.d` 只在数据卷为空时执行一次,所以**拉新代码后必须手动跑一次上面这条命令**,
否则新增的列不会出现在既有库里(表现为 `column ... does not exist`)。引入版本化迁移工具
(见第 6 节)之前,这是唯一的升级通路。

---

## 5. 几个容易踩的配置点

- **`SECRET_KEY`**:凭据加密(AES-256-GCM)密钥,`model_configs.api_key` 与 CMS 站点密钥都靠它。
  缺失时应用**拒绝以明文保存**并返回 503(fail-closed),而不是静默降级。`CMS_SECRET_KEY` 是历史别名,仍兼容。
- **`COOKIE_SECURE`**:留空时按 `PUBLIC_BASE_URL` 的协议推断。默认 compose 部署是纯 http(前端只发布 80),
  若强行下发 `Secure` Cookie,浏览器会丢弃它 —— 表现为"登录接口 200,但立刻退回登录页"。
  接 TLS 后把 `PUBLIC_BASE_URL` 改成 `https://…` 即可,无需手改这里。
- **`WORKER_ID`**:留空 = 用容器主机名(`--scale` 的副本之间天然唯一)。
  写死同一个值会让 `recoverOrphans` 的前缀扫描抢走其他副本在途的任务。
- **`AUTH_DEV_BYPASS`**:开启后 `X-Dev-Token` 可绕过登录并拿到 admin 身份,**是真实后门**,
  仅限开发期;开启时启动日志会打 WARN。
- **`CRAWL_ALLOW_PRIVATE_HOSTS`**:抓取出站白名单默认拒绝内网/本机目标(SSRF 防护)。
  只有跑抓取合规校验(它的 mock 站点在 127.0.0.1)时才需要 true,生产不应出现该变量。
- **`INTERNAL_API_TOKEN`**:服务间鉴权令牌。**配成空串会被拒绝启动请求(503)**,
  而不是跳过校验 —— 这是刻意的 fail-closed。

---

## 6. 已知缺口(有意留在这里,不假装已经解决)

按"影响 × 修复成本"排列,细节与证据见各文件注释:

1. **没有版本化迁移工具**。`init.sql` 幂等可重跑,但没有版本表、没有 down、没有"CI 跑一次旧库升级"的用例,
   全靠人工执行(见第 4 节)。数据模型要长期演进,应当引入 TypeORM migrations 或独立的 `infra/migrations/*.sql` + 版本表。
2. **模型参数部分硬编码在业务代码里**(`temperature` / `max_tokens`),与 PRD 9.2 冲突;
   `model_configs` 也缺 `timeout` 列。用户在模型配置中心改这些值不会生效(调用参数优先级更高)。
3. **RAG 的"重排"是**基于嵌入的 MMR 去冗余 + 相关性阈值(PRD 6.3),**没有引入专门的
   rerank 模型**(cross-encoder 之类):对本地小模型场景性价比不高,但效果上限也确实低于
   真重排。换 embed 模型后需要重新入库(检索只取当前模型的分块,`skipped_other_model`
   会告诉你跳过了多少条),目前**没有**"换模型自动重建"的迁移路径。
4. **同 URL 重复入库现在会先删旧分块**(此前只 INSERT,重新入库会让新旧两版同时留在库里,
   检索结果被重复内容占满)。删+插在同一连接的事务里,但**不是**分批/增量更新 ——
   分块策略变化时同样需要整篇重来。
5. **Redis 没有启用认证且端口发布到宿主**。队列里是任务 id 与进度事件,能连宿主的进程即可读写;
   生产应改为容器网络内可达或启用 ACL。
6. **compose 没有资源限制**(`mem_limit` / `cpus`)。日志轮转已配(`x-logging` 锚点,10MB×3),
   但 ollama 占满内存时仍会拖垮宿主;具体限额应按机器规格设定,不适合在仓库里写死。
7. **没有监控与告警出口**。没有 `/metrics`、没有结构化日志、没有 Prometheus/Grafana;
   告警页是"有人访问时才探活"的拉模型,没有 webhook/Slack 推送 —— 没人看的时候服务挂了不会有人知道。
8. **`reports.summary` 对 6 张增长表用 `getMany()` 全量拉取后在 JS 里聚合**,没有分页上限;
   `ai_tasks` 的 `output_json` 里存整篇正文,任务量上来后会成为内存风险。
9. **连接池与上游连接复用**:ai-service 每次模型调用都新建 `httpx.Client`(没有 keep-alive),
   对本地 Ollama 代价可忽略,对外部 Provider 是每次重建 TLS。
10. **仓库里没有 LICENSE**;`frontend/README.md` 仍是 Vite 模板原文。
11. **抓取合规仍有未实现项**:robots 的 `Request-rate` 已解析并参与限速(与 `Crawl-delay` 取更严格者),
    `Sitemap` 已用于站内审计的 URL 发现;**未做的**是 sitemap 的 `lastmod`/`priority` 等字段
    (审计不做优先级排序),以及 robots 的 `Host`/`Clean-param` 之类非标准指令。
    `robots.txt` 取不到(5xx/网络异常)时默认**放行**并告警,严格场景要显式设 `CRAWL_ROBOTS_ON_ERROR=deny`。
    跨进程限速两侧都已实现,且共用同一批 Redis 槽位键(NestJS 与 Python 各一份实现,
    `verify:crawl` 第 10 节验的就是"Node 与 Python 同时抓同一 origin 守同一条最小间隔")。
12. **CMS 只对接了 WordPress 的"发布 + 分类/标签 + 媒体"**,SEO 插件字段(Yoast/RankMath 的
    meta title/description、canonical)没有写入,自定义字段(post meta)也没开放;
    webhook 与站内发布没有媒体库概念(导入图片会明确拒绝,不是静默忽略)。
    媒体只支持"给一个图片 URL 由我们抓取导入",没有做浏览器端直接上传(前端上传 multipart 还需
    引入 multer 与相应类型依赖)。
13. **媒体去重只按 (站点, 来源 URL)**。同一个文件换一个 URL(带查询串、CDN 参数)会被当成两张图重新上传;
    也没有"远端已存在同名附件就复用"的探测。

---

## 7. 合规与安全设计(为什么这样写)

- **AI 披露标记**(PRD 11):`articles.ai_generated` 与四种披露方式(`none` / `meta` / `jsonld` / `visible`)由站点策略决定,
  在**渲染时**注入而不是改写库里的正文 —— 策略变化后老文章重新渲染即可生效,也不会污染人工编辑的内容。
  只对模型真正参与过的文章标注,站内公开页与外部站点分别留痕。
- **抓取合规**(PRD 11):robots.txt 按 RFC 9309 常用子集解析(含 `*` 通配与 `$` 结束锚点、`Sitemap`、
  `Request-rate`)、按 origin 缓存、按源串行限速(取 `Crawl-delay`、`Request-rate` 与配置值里最严格的那个)、
  UA 必带项目标识且强制 ASCII。
  限速分两层:进程内串行 + Redis 令牌槽(`SET seogeo:crawl:slot:<origin> 1 NX PX <interval>`)——
  后者让**多实例、甚至 NestJS 与 Python 两侧**共享同一节奏(实测同一 origin 跨语言间隔 777ms vs 配置 800ms;
  没有共享槽位时两个进程只隔 48ms)。NestJS 与 Python **两侧各有一份实现**,规则必须一致 ——
  判定表放 `infra/*-vectors.json` 由两侧测试共测,另有随机对撞脚本核对网段表。
- **出站地址白名单**(SSRF):所有"把用户给的 URL 拿去请求"的入口(外链检查、站内审计、竞品分析、
  RAG 入库、CMS 媒体导入、Sitemap 发现)都拒绝解析到内网/本机的目标,域名解析出多条地址时任意一条落在内网即拒,
  **重定向逐跳重新校验** —— 否则"先给一个公网域名、再 302 到 169.254.169.254"就是现成的绕过。
  连 `robots.txt` 本身也先过白名单:否则判定一个内网地址时会先发一次请求过去(盲 SSRF)。
  本地校验用 `host:port` 形式的白名单只放开 mock 站点,而不是把整条防线关掉。
- **站内审计的 URL 发现**:站点自己给出的页面清单在 robots 的 `Sitemap` 声明与 sitemap 文件里,
  审计入口据此把"一次审一个 URL"变成"能审整个站点"(支持 sitemap 索引展开,并硬性限制 sitemap 个数与 URL 条数)。
  **发现 ≠ 放行**:sitemap 里列着 robots 不让抓的路径是常见情况,真去抓时仍走同一套合规判定。
- **CMS 媒体导入**:三道闸门缺一不可 —— 出站白名单(SSRF)→ 按 **magic bytes** 判类型(只放行
  PNG/JPEG/GIF/WebP;SVG 能带脚本,而上传后由对方站点当静态资源对外提供,等于存储型 XSS)→ 大小上限;
  同一 (站点, 来源 URL) 只上传一次,重复发布不会把对方媒体库塞满重复图片。
- **公开页加固**:`/blog/:id` 只服务 `published` 状态的文章,正文经白名单消毒后才渲染,
  同时下发不含任何脚本源的 CSP —— 消毒与 CSP 是两层,任一层单独都不够。
- **越权防护**:全局 `AuthGuard` + `ProjectScopeGuard`。守卫以**资源的真实归属**为准,
  请求体/查询串里的 `project_id` 只允许与之一致 —— 否则会出现"带上自己有权限的 project_id 通过校验、
  却按路径 id 去改别人项目资源"的越权。
- **凭据**:AES-256-GCM 加密存储,密钥缺失时 fail-closed;任何响应体都不回传密钥原文(只回传"是否已配置")。
