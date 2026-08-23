# SeoGeo Agent — 项目需求文档（Ollama / FastAPI 技术增强版）

> 版本：v2.0  
> 日期：2026-08-09  
> 状态：Draft  
> 说明：本版在现有 `PRD.md` 基础上，保留 `React + NestJS + PostgreSQL + Redis` 的主干设计，新增 `Ollama`、`Python FastAPI`、本地模型推理、RAG 服务边界与部署约束，用于指导 MVP 到 v1.0 的技术落地。

---

## 1. 项目概述

SeoGeo Agent 是一款面向独立站运营者、内容营销团队与 SEO 专员的智能代理平台。系统围绕“关键词研究 → 内容生成 → 站内优化 → 外链运营 → 数据监控”构建闭环，同时覆盖 GEO 场景，即面向 Perplexity、ChatGPT Search 等生成式搜索入口的内容可见性优化。

本项目的目标不是单点生成文章，而是提供一套可持续运行的 SEO 工作台：用户可以在同一个系统里完成选题、生成、审核、发布、审计与复盘。技术上，平台需要同时支持云端模型调用与本地模型推理，避免过度依赖单一外部模型供应商。

### 1.1 核心价值

- 自动化执行重复的 SEO 与内容生产流程，减少人工切换工具的成本。
- 通过 `RAG + 工作流编排 + 审计规则` 降低内容幻觉与结构错误。
- 支持 `Ollama` 本地模型接入，在开发环境或私有部署环境中实现更低成本、更高可控性的 AI 能力。
- 支持从单项目模式扩展到多租户 SaaS 模式，为后续商业化预留架构空间。

### 1.2 目标用户

| 用户角色 | 典型场景 | 核心诉求 |
|---|---|---|
| 独立站运营者 | 管理品牌站内容与自然流量 | 快速得到可发布、可审计的 SEO 内容 |
| 内容营销团队 | 批量生产专题文章与落地页 | 提高选题效率，统一内容质量 |
| SEO 专员 | 站内优化、竞品监测、外链管理 | 把分散的分析工作集中到一个系统 |
| 技术团队 | 对接 CMS、扩展规则、部署私有化 | 要求架构清晰、服务边界明确、易扩展 |

---

## 2. 产品目标

### 2.1 MVP 目标

MVP 阶段聚焦三条核心链路：关键词智能研究、RAG 增强写作、站内基础审计。系统必须先验证“内容生产效率提升”和“页面结构质量提升”这两个结果，再继续扩展外链运营和多项目协作能力。

### 2.2 成功指标

| 指标 | 目标值 | 说明 |
|---|---|---|
| 关键词扩展耗时 | `< 15s` | 单次种子词扩展 |
| 大纲生成耗时 | `< 20s` | 含 RAG 检索 |
| 2000 字文章生成耗时 | `< 90s` | 本地模型允许更长时延 |
| 单页站内审计耗时 | `< 10s` | 基础结构扫描 |
| SEO 自检通过率 | `>= 80%` | 首次生成后自动评分 |
| 人工修改比例 | `< 30%` | 以正文段落改写比例衡量 |

---

## 3. 产品范围

### 3.1 本期范围

- 关键词发现、聚类、意图分类
- 基于 RAG 的大纲生成与长文写作
- GEO 友好的答案块、列表、表格生成
- 站内结构审计：`H 标签`、`Meta`、`Alt`、`Schema`
- 项目维度的任务列表与生成记录
- 模型配置中心，支持 `Ollama` 与第三方模型切换

### 3.2 暂不纳入本期

- 完整多租户计费
- 外链自动外联发送
- 高级团队协作审批流
- 大规模分布式爬虫集群

---

## 4. 技术设计原则

- 业务 API 与 AI 推理服务分层，避免把模型逻辑直接耦合进主业务服务。
- 所有 AI 任务必须具备可观测性，至少记录：输入摘要、模型、耗时、状态、错误。
- 模型提供方必须可替换，系统不能依赖单一 `OpenAI` 或单一云厂商。
- 本地开发环境优先支持 `Ollama`，降低调试成本；生产环境允许按需切换到外部 LLM。
- 长耗时任务统一异步化，前端通过 `SSE` 或 `WebSocket` 获取进度。

---

## 5. 总体架构

### 5.1 架构分层

| 层级 | 服务 | 职责 |
|---|---|---|
| 前端层 | `React 18 + TypeScript + Recharts` | 仪表盘、数据报表、编辑器、审计报告、任务中心 |
| BFF / 业务 API 层 | `NestJS` | 用户、项目、权限、任务调度、配置管理、统一 API 出口 |
| AI 服务层 | `Python FastAPI` | Prompt 编排、模型路由、RAG 检索、生成任务执行、SEO 自检 |
| 模型运行层 | `Ollama` | 本地或私有化部署的 LLM / Embedding 模型推理 |
| 数据层 | `PostgreSQL + pgvector` | 业务数据、任务日志、文档分块、向量索引 |
| 队列与缓存层 | `Redis` | 任务队列、状态缓存、限流、会话状态 |
| 采集层 | `Playwright / Cheerio / Scrapy` | SERP 抓取、页面抓取、结构提取、竞品分析 |

### 5.2 推荐架构图

```text
React Frontend
   │
   │ HTTPS / SSE / WebSocket
   ▼
NestJS API Gateway
   ├── 用户 / 项目 / 权限 / 任务编排
   ├── CMS 集成 / 报表导出 / 系统配置
   └── 调用 AI Service / Queue / DB
           │
           │ HTTP / Internal API
           ▼
Python FastAPI AI Service
   ├── Prompt Orchestrator
   ├── RAG Retrieval Service
   ├── SEO Audit Analyzer
   ├── Model Router
   └── Workflow Executor
           │
    ┌──────┴───────────┐
    ▼                  ▼
 Ollama            External LLM APIs
    │
    ▼
LLM / Embedding Models

PostgreSQL + pgvector
Redis
Crawler Workers
```

---

## 6. 技术选型

### 6.1 核心技术栈

| 模块 | 技术 | 选型说明 |
|---|---|---|
| 前端 | `React 18` + `TypeScript` + `Vite` + `Recharts` | 适合快速构建高交互后台与富文本编辑器；面向用户的数据报表统一采用 `Recharts` 图表库渲染（如关键词分布、任务统计、审计评分等） |
| 业务后端 | `NestJS` | 负责 BFF、用户体系、项目管理、任务入口与权限控制 |
| AI 服务 | `Python 3.11+` + `FastAPI` | 负责模型调用、RAG、工作流执行与 AI 相关接口 |
| 本地模型运行时 | `Ollama` | 提供本地模型推理与 Embedding 接口，适合开发、内网和私有化场景 |
| 工作流编排 | `LangGraph` 或自定义状态机 | 用于内容生成、审计、自检与回退机制 |
| RAG | `pgvector` + `Sentence Transformers` / `Ollama Embeddings` | 减少额外向量库依赖，便于统一运维 |
| 数据库 | `PostgreSQL 15+` | 存储项目、关键词、文章、审计结果、任务日志 |
| 队列 | `Redis` | 支撑异步任务与任务状态缓存 |
| 爬虫 | `Playwright`、`Cheerio`、`Scrapy` | 覆盖动态站点与轻量页面抓取 |

### 6.2 Ollama 接入要求

`Ollama` 在本项目中不是简单的可选模型源，而是一个明确的推理层。系统必须支持通过配置切换不同模型，并且在 `FastAPI AI Service` 内对模型调用进行统一封装。

| 项目 | 要求 |
|---|---|
| 调用方式 | `FastAPI` 通过 `Ollama HTTP API` 调用，不允许前端直连 |
| 支持能力 | Chat、Completion、Embedding |
| 最低要求 | 支持至少一个通用生成模型和一个向量模型 |
| 推荐模型 | `qwen2.5` / `llama3.x` / `mistral` 系列，按机器资源选配 |
| 配置项 | `base_url`、`model_name`、`timeout`、`temperature`、`max_tokens` |
| 兜底策略 | `Ollama` 不可用时，可切换到外部 LLM Provider |

### 6.3 FastAPI 服务职责

`FastAPI` 不承担用户、权限、项目这类核心业务逻辑，而是专注于 AI 能力编排。这样可以把 AI 任务的复杂性隔离开，同时降低对 `NestJS` 主服务的侵入。

建议拆分以下内部模块：

- `model_router`: 统一管理 `Ollama`、OpenRouter、OpenAI 等模型调用
- `rag_service`: 文档切分、向量化、召回、重排
- `content_service`: 关键词到大纲、正文、FAQ、摘要的生成流程
- `audit_service`: 结构审计、SEO 规则评分、改写建议输出
- `workflow_service`: 任务状态、阶段推进、人工审核点控制

---

## 7. 核心功能需求

### 7.1 关键词智能研究

| 功能点 | 描述 | 优先级 |
|---|---|---|
| 种子词扩展 | 输入种子词后，系统调用 SERP 数据源并结合模型生成长尾词、疑问词、比较词 | P0 |
| 搜索意图分类 | 自动标记为信息型、交易型、导航型、商业调研型 | P0 |
| 关键词聚类 | 通过向量相似度聚合同主题关键词，减少内容内耗 | P1 |
| 优先级评分 | 综合搜索量、竞争度、内容缺口给出执行优先级 | P1 |

### 7.2 AI 内容生成

| 功能点 | 描述 | 优先级 |
|---|---|---|
| RAG 素材构建 | 抓取 Top SERP 页面并切分入库，生成前先召回相关片段 | P0 |
| 大纲生成 | 基于关键词意图与 RAG 上下文输出 H2/H3 结构与写作建议 | P0 |
| 分阶段写作 | 引言、主体、FAQ、结论可分阶段生成与重试 | P0 |
| GEO 结构增强 | 优先产出直接答案块、列表、表格、FAQ 结构 | P1 |
| 模型切换 | 用户可选择 `Ollama` 本地模型或外部模型方案 | P1 |

### 7.3 站内 SEO 审计

| 功能点 | 描述 | 优先级 |
|---|---|---|
| H 标签检测 | 检查层级断裂、多个 H1、关键词缺失 | P0 |
| Meta 检测 | 检查标题与描述缺失、重复、超长等问题 | P0 |
| 图片 Alt 检测 | 检查缺失、堆砌与图片过大问题 | P0 |
| Schema 检测 | 检查 JSON-LD 结构、必填字段与语法问题 | P0 |
| SEO 改写建议 | 基于规则与模型分析输出具体修复建议 | P1 |

### 7.4 任务中心

| 功能点 | 描述 | 优先级 |
|---|---|---|
| 任务列表 | 展示生成、审计、抓取任务及执行状态 | P0 |
| 阶段进度 | 显示每个 AI 工作流所处节点与耗时 | P0 |
| 人工审核门 | 对大纲确认、正文确认等节点进行人工继续或回退 | P1 |
| 历史记录 | 可查看输入摘要、输出结果、模型与耗时 | P1 |

---

## 8. AI 工作流设计

### 8.1 内容生成工作流

```text
用户选择关键词
  → 构建检索任务
  → 抓取 SERP 页面并入库
  → 检索相关片段
  → 生成文章大纲
  → 人工确认或自动继续
  → 分段生成正文
  → SEO 自检与规则评分
  → 输出 HTML / Markdown
```

### 8.2 模型路由规则

| 场景 | 默认模型源 | 说明 |
|---|---|---|
| 本地开发 | `Ollama` | 调试成本低，适合快速开发 |
| 私有部署 | `Ollama` | 满足内网和数据敏感场景 |
| 在线生产 | `Ollama` 或外部 LLM | 视吞吐与质量要求动态选择 |
| Embedding | `Ollama Embeddings` 或本地向量模型 | 与主文档库统一管理 |

### 8.3 失败回退机制

- 模型超时：重试一次，仍失败则切换备用模型。
- 检索为空：允许进入降级生成，但结果需打低可信度标记。
- SEO 自检分数低于阈值：自动回到润色节点再生成一次。
- `Ollama` 服务不可用：记录告警并回退到外部模型提供方。

---

## 9. 数据设计

### 9.1 核心表

```sql
projects (id, name, domain, language, created_at)
keywords (id, project_id, keyword, intent, cluster_id, priority_score, status)
articles (id, project_id, keyword_id, title, content_html, outline_json, status, model_provider, model_name, created_at)
audit_reports (id, project_id, url, result_json, score, created_at)
documents (id, project_id, source_url, content_chunk, embedding, metadata_json)
ai_tasks (id, task_type, status, input_json, output_json, error_message, started_at, finished_at)
model_configs (id, provider, model_name, base_url, is_default, is_active)
```

### 9.2 新增数据要求

- `articles` 必须记录生成模型来源与模型名称，便于对比质量。
- `ai_tasks` 必须记录阶段状态和失败原因，便于排查。
- `model_configs` 用于管理 `Ollama` 与外部模型配置，不允许把模型参数硬编码在业务代码中。

---

## 10. API 设计边界

### 10.1 NestJS 对外接口

- 项目管理接口
- 关键词任务发起接口
- 内容生成任务发起接口
- 审计任务发起接口
- 任务状态查询接口
- 模型配置管理接口

### 10.2 FastAPI 内部接口

- `/generate/outline`
- `/generate/article`
- `/audit/page`
- `/rag/index`
- `/rag/search`
- `/models/chat`
- `/models/embed`

要求：

- 所有内部接口仅供服务间调用，不直接暴露给前端。
- `NestJS` 负责鉴权与权限校验，`FastAPI` 负责执行与返回结构化结果。
- 所有 AI 接口返回统一字段：`status`、`trace_id`、`duration_ms`、`data`、`error`。

---

## 11. 非功能性需求

| 类别 | 要求 |
|---|---|
| 性能 | 普通生成任务响应应在可接受范围内，本地模型允许比云模型更高时延，但需明确进度反馈 |
| 并发 | 至少支持 100 个异步抓取或生成任务排队执行 |
| 可扩展性 | `NestJS`、`FastAPI`、`Ollama`、Worker 可独立扩容 |
| 安全 | 前端不得直接访问模型服务；用户数据加密存储；内部接口需要服务级鉴权 |
| 可观测性 | 必须记录任务日志、模型耗时、错误率、回退次数 |
| 合规 | 内容结果需支持 AI 辅助标记；抓取需遵守站点规则与公开接口限制 |

---

## 12. 部署要求

### 12.1 本地开发环境

推荐采用 `Docker Compose` 启动以下服务：

- `frontend`
- `nestjs-api`
- `fastapi-ai`
- `postgres`
- `redis`
- `ollama`
- `worker`

### 12.2 环境变量

| 变量 | 说明 |
|---|---|
| `DATABASE_URL` | PostgreSQL 连接串 |
| `REDIS_URL` | Redis 连接串 |
| `OLLAMA_BASE_URL` | `Ollama` 服务地址 |
| `DEFAULT_CHAT_MODEL` | 默认聊天模型 |
| `DEFAULT_EMBED_MODEL` | 默认向量模型 |
| `FALLBACK_LLM_PROVIDER` | 兜底模型提供方 |
| `INTERNAL_API_TOKEN` | `NestJS` 与 `FastAPI` 间调用令牌 |

### 12.3 生产部署建议

- `Ollama` 建议部署为独立模型节点，避免与主 API 争抢资源。
- `FastAPI` 应与 Worker 分离，避免长任务阻塞 API。
- PostgreSQL 需开启定期备份，`pgvector` 索引按数据规模规划。

---

## 13. 里程碑

| 阶段 | 周期 | 交付内容 |
|---|---|---|
| MVP | 4 周 | 关键词研究、RAG 大纲生成、基础文章生成、`Ollama` 接入 |
| v1.0 | +3 周 | FastAPI AI 服务稳定化、站内审计、任务中心、模型配置中心 |
| v1.5 | +3 周 | GEO 结构优化、多模型路由、生成质量对比 |
| v2.0 | +4 周 | 外链监控、CMS 发布、多项目管理、私有化部署增强 |

---

## 14. 风险与应对

| 风险 | 说明 | 应对方式 |
|---|---|---|
| 本地模型质量不稳定 | 小模型在长文与事实表达上不稳定 | 保留外部模型兜底；关键阶段可双模型复核 |
| `Ollama` 资源占用高 | CPU / GPU 占用波动大 | 独立部署模型节点，按模型规格控制并发 |
| AI 服务职责膨胀 | 业务逻辑混入 `FastAPI` | 严格限制 `FastAPI` 仅处理 AI 编排与推理 |
| 抓取质量不稳定 | 页面反爬或内容噪声影响 RAG | 引入清洗、去重、召回评分与失败重试 |
| 生成结果不可追踪 | 无法定位是模型、Prompt 还是检索问题 | 建立任务日志、trace_id、输入输出摘要和模型版本记录 |

---

## 15. 本版结论

SeoGeo Agent 的下一版不应只停留在“接一个云端大模型”的实现方式，而应升级为“业务服务 + AI 编排服务 + 可替换模型运行时”的三层结构。`Ollama` 提供本地推理能力，`Python FastAPI` 负责 AI 编排与服务化输出，`NestJS` 继续承担业务主干与统一 API 出口；这样可以同时满足开发效率、可控成本、私有化部署与后续多模型演进的需要。

