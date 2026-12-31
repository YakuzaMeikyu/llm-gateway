# llm-gateway

wechat-push 的独立公开仓库（仓库名 `llm-gateway`）：管理控制台前端（`web/`）、Rust LLM 流量网关（`gateway/`）、Node 用量计算后端（`usage-worker/`）与跨组件共享契约（`contracts/`）。三个组件放在同一个仓库中维护，不同功能版本通过分支开发。

本仓库从私有仓库 `YakuzaMeikyu/wechat-push` 的 `48b7389` 基线抽取；外部 Hub（成员与绑定管理、MCP / 技能配置、LLM 控制面 API、内部接口）与成员 Agent、`git-sync` 不在本仓库范围。

## 组件

| 目录 | 技术栈 | 职责 |
|---|---|---|
| `gateway/` | Rust 1.85 + axum + reqwest + redis | 鉴权（Agent HMAC token）、固定模型 `AGI`、按时间窗口粘性的随机加权路由、上游请求改写（`upstreamModel` 与 `reasoning_effort`）、SSE 字节一致透传、usage 旁路解析并写入 Redis Stream |
| `usage-worker/` | Node 26 + TypeScript + redis | 消费 Redis Stream、校验并归一 usage 事件、按事件携带有效价格计算成本、幂等提交外部 Hub 入账，失败批次不 ACK 并按退避重试 / `XAUTOCLAIM` 回收 |
| `web/` | React 19 + Vite + TypeScript | 管理控制台：总览、通讯录与 MCP、模型网关（Provider / Target / 分时定价）、用量统计、Skill 与插件市场、镜像发布、上下文工程统计、版本信息；构建产物由外部 Hub 静态托管 |
| `contracts/` | JSON + TypeScript | usage 事件与统计类型、`peakSchedule` 校验边界、成本公式与分时判定、路由 / 灰度分桶、工具链版本与共享计费向量 |

## 架构

```
Agent / 调用方
  │  Bearer wr_<base64url(agentId)>.<base64url(HMAC-SHA256)>
  │  POST {baseUrl}/chat/completions  (model = AGI)
  ▼
gateway（Rust，默认 :8081）
  ├─ 每 CONFIG_POLL_INTERVAL_MS 拉取 HUB_CONFIG_URL 配置快照，失败沿用旧快照
  ├─ 按 ROUTING_WINDOW_MS 时间窗口随机加权选 Target（窗口内粘性、跨窗口重抽）
  ├─ 改写 model / reasoning_effort / Authorization，上游响应逐字节透传
  └─ XADD USAGE_STREAM（Redis 失败不影响响应）
  ▼
Redis Stream ──XREADGROUP usage-compute──▶ usage-worker（Node）
                                             ├─ 校验、归一、缺值记 null
                                             ├─ 计算 costMicros（未缓存输入 / 缓存创建 / 缓存读取 / 输出）
                                             └─ POST HUB_INGEST_URL（2xx 后才 XACK）
  ▼
外部 Hub（不在本仓库）
  ├─ /api/llm/* 管理 API
  ├─ GET /internal/gateway/config（x-gateway-token）
  └─ POST /internal/usage/ingest（x-hub-internal-token，按 eventId 幂等）

web（React 控制台）── /api/*、/healthz ──▶ 外部 Hub
```

接口与计费规则契约见 [`docs/llm-gateway.md`](docs/llm-gateway.md)；控制台页面说明见 [`docs/console.md`](docs/console.md)。

## 环境变量

### gateway

| 变量 | 默认 | 说明 |
|---|---|---|
| `HUB_CONFIG_URL` | 无（必填） | 配置快照地址，如 `http://hub:8080/internal/gateway/config` |
| `LLM_GATEWAY_TOKEN` | 无（必填） | 拉取配置时发送的 `x-gateway-token` |
| `LLM_GATEWAY_AGENT_SECRET` | 无（必填） | 校验 Agent token 的共享密钥 |
| `REDIS_URL` | `redis://redis:6379` | Redis 连接串 |
| `USAGE_STREAM` | `wechat:llm:usage:events` | usage Stream key |
| `HOST` / `PORT` | `0.0.0.0` / `8081` | 监听地址 |
| `CONFIG_POLL_INTERVAL_MS` | `2000` | 配置拉取间隔 |
| `ROUTING_WINDOW_MS` | `60000` | 路由时间窗口长度（毫秒） |
| `UPSTREAM_CONNECT_TIMEOUT_MS` | `10000` | 上游连接超时 |
| `UPSTREAM_TIMEOUT_MS` | `300000` | 非流式上游总超时；流式响应头超时 |
| `UPSTREAM_STREAM_IDLE_TIMEOUT_MS` | 等于 `UPSTREAM_TIMEOUT_MS` | 流式响应体两次数据之间的空闲超时 |

### usage-worker

| 变量 | 默认 | 说明 |
|---|---|---|
| `REDIS_URL` | `redis://redis:6379` | Redis 连接串 |
| `USAGE_STREAM` | `wechat:llm:usage:events` | 消费的 Stream |
| `USAGE_GROUP` | `usage-compute` | 消费组 |
| `USAGE_CONSUMER` | `usage-worker-1` | 消费者名 |
| `HUB_INGEST_URL` | `http://adapter:8080/internal/usage/ingest` | 外部 Hub 入账地址 |
| `HUB_INTERNAL_TOKEN` | 无 | 入账时发送的 `x-hub-internal-token` |
| `BATCH_SIZE` | `50` | 每批条数 |
| `BLOCK_MS` | `5000` | `XREADGROUP` 阻塞毫秒 |
| `CLAIM_IDLE_MS` | `60000` | `XAUTOCLAIM` 最小空闲毫秒 |
| `CLAIM_INTERVAL_MS` | `30000` | 回收旧 pending 的间隔 |
| `INGEST_RETRY_ATTEMPTS` | `5` | 单批失败重试次数（指数退避） |

## 本地开发

前置：Node `>=26.8.2`；Rust `1.85`（`gateway/` 单测与构建；无本地 cargo 时 `npm run test:gateway` 自动回退到 Docker `rust:1.85-bookworm`）。

```bash
npm ci
npm run install:all
npm test
npm run build
npm run test:gateway
npm run lint
npm run verify -- run --feature stack
```

- `npm ci`：安装仓库根目录依赖（PFK `@yakuzaryo/project-framework-kit@0.3.0`）。
- `npm run install:all`：在 `web/` 与 `usage-worker/` 执行 `npm ci`。
- `npm test`：契约生成物一致性 + 共享契约向量 + Web 单测 + usage-worker 单测。
- `npm run build`：构建 Web（`web/dist`）与 usage-worker（`usage-worker/dist`）。
- `npm run test:gateway`：`cargo test --locked`（Rust 单测与共享契约向量）。
- `npm run lint`：PFK 禁止注释检查。
- `npm run verify -- doctor` / `npm run verify -- run --feature stack`：按 `verify.config.json` 执行并产出 `.task/evidence/<run-id>/manifest.json` 与 `.task/verify/latest.json`。

前端本地开发：

```bash
cd web
npm run dev
```

Vite 在 `5173` 启动，并把 `/api`、`/agent-web`、`/healthz` 代理到本地 `http://127.0.0.1:8080`（外部 Hub）。

## 契约与生成物

- 修改 `contracts/` 后运行 `npm run contracts:generate`；不要手改 `*.generated.*` 与 `*_generated.rs`。
- `npm run contracts:check` 校验生成物一致性与 `contracts/pricing-vectors.json` 共享向量。
- 生成文件：`gateway/src/usage_event_generated.rs`、`gateway/src/pricing_vectors_generated.rs`、`gateway/src/peak_schedule_contract_generated.rs`、`usage-worker/src/usage-event.generated.ts`、`usage-worker/src/peak-schedule.generated.ts`、`usage-worker/src/pricing.generated.ts`、`web/src/usage-stats.generated.ts`、`web/src/toolchain-versions.generated.ts`、`contracts/peak-schedule.generated.ts`。
- `web/test/hub-routes.json` 是抽取基线时外部 Hub 的路由快照，`web/test/api-contract.test.ts` 用它校验前端请求；外部 Hub 路由变化时同步更新。

## Docker 镜像

```bash
docker build -t llm-gateway:local gateway
docker build -t wechat-push-usage-worker:local usage-worker
```

`web/` 没有独立 Dockerfile：`npm run build` 生成 `web/dist`，由外部 Hub 静态托管。

## 分支与版本

- `main` 是当前基线（抽取自 `wechat-push` 的 `48b7389`）。
- 不同功能版本在独立分支开发，例如 `feature/<name>` 或按版本命名的长期分支；完成后通过 PR 合入 `main`。
- GitHub Actions（`.github/workflows/ci.yml`）在每次分支推送与 PR 上运行，使用 GitHub 托管 runner（`ubuntu-latest`）与仓库内 PFK 验证（`npm run verify -- run --feature stack`）。
- 提交前按仓库 `AGENTS.md` 与 `.agents/skills/` 执行 PFK 验证、禁止注释检查与证据要求。

## 已知限制

- 控制台页面调用的 Hub 管理 API（`/api/*`）不在本仓库；独立运行控制台需要提供兼容的外部 Hub。
- `gateway` 的配置来自外部 Hub 的 `GET /internal/gateway/config`，`usage-worker` 向外部 Hub 的 `POST /internal/usage/ingest` 入账；两者单独运行时需要兼容的外部 Hub 与 Redis。
- 仓库包含抽取基线时的完整代码与测试；完整平台联调（真实 Hub、Redis 容器、gateway 容器、usage-worker 容器）仍由外部仓库验证。

## 许可

仓库代码以 [MIT](LICENSE) 许可分发。第三方素材（`web/public/breach-atlas.webp`）与字体（SIL OFL 1.1）的归属和许可文本见 `web/public/ASSETS.md` 与 `web/public/fonts/OFL.txt`。
