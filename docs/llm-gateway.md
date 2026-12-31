# 独立 LLM 流量网关与用量治理

> 文档状态：契约（LLM 控制面、网关、usage-worker 与计费算法的单一来源；修改接口时先更新本文）

本文是外部 Hub 控制面、Rust 流量网关、usage-worker 与 Web 控制台共同遵守的接口契约。本仓库包含 `gateway/`、`usage-worker/`、`web/` 与 `contracts/`；Hub（`server/`）、成员 Agent（`agent/`）与 `git-sync/` 不在本仓库，文中 Hub 管理 API 与内部接口是外部 Hub 需要提供的契约。

## 1. 组件与边界

```
成员 DSH 容器（wechat-agent-u<memberId>）/ 其它 Agent 调用方
   │  Bearer wr_<base64url(agentId)>.<base64url(HMAC-SHA256)>
   │  POST {LLM_GATEWAY_PUBLIC_BASE_URL}/chat/completions  (model = 固定模型名 AGI)
   ▼
gateway（Rust，容器内 8081，不对外发布端口）
   ├─ 每 2s GET HUB_CONFIG_URL 拉取配置快照，失败沿用旧快照
   ├─ 固定模型名 AGI；按 ROUTING_WINDOW_MS 时间窗口随机加权选 Target（窗口内粘性、跨窗口重抽，与 agentId 无关）
   ├─ 把 model 改写为 upstreamModel，按 target.effort 写入 reasoning_effort，把 Authorization 换成 Provider API Key
   ├─ 响应体（含 SSE）逐字节原样透传
   ├─ 旁路解析 usage / 状态 / duration / TTFT / error
   └─ XADD wechat:llm:usage:events（Redis 失败不影响响应）
   ▼
Redis Stream ──XREADGROUP usage-compute──▶ usage-worker（Node，容器）
                                              ├─ 校验、归一、缺值记 null
                                              ├─ costMicros 按未缓存输入 / 缓存创建 / 缓存读取 / 输出分别计价（按事件携带的有效价格，见第 8 节）
                                              └─ POST /internal/usage/ingest（2xx 后才 XACK）
   ▼
Hub（外部服务，不在本仓库；容器内 8080，宿主 8848）
   ├─ /api/llm/* 管理 API（Provider / 固定模型 AGI 能力 / Target）
   ├─ GET /internal/gateway/config（x-gateway-token）
   ├─ POST /internal/usage/ingest（x-hub-internal-token，按 eventId 幂等，事务内重算分钟桶 rollup）
   └─ 不监听任何 LLM 端口
```

- 不再有模型别名（alias）和默认 alias：Agent 侧模型名固定为 `AGI`，Agent 不接触 Provider、上游模型名、effort 配置与厂商密钥。
- 路由权重只隔离「Provider + 上游模型 + effort」：同一 Provider 的同一上游模型可以按不同 effort 配置多条带权重的 Target；Agent 请求不携带 effort，由 gateway 按命中的 Target 注入上游 `reasoning_effort`（见第 7 节）。
- 分时计费（高峰 / 低峰）：Target 的 4 个基础价格是低峰（空闲）时段价格，另可配置 4 个高峰时段价格与 `peakSchedule`（高峰时段规则）；gateway 在请求进入时用事件 `ts` 判定所处时段，高峰时段按「高峰价格（该维度未配置时回退低峰价格）」计价，其余时段按低峰价格计价，并把实际采用的价格与 `pricePeriod`（`peak`/`off_peak`）写入 usage 事件；未配置 `peakSchedule` 的 Target 全时段按低峰价格计价。`GET /api/llm/pricing-presets` 提供 DeepSeek 预设计费（含高峰/低峰价格与北京时间高峰规则），控制台添加 Target 时可按上游模型套用（见第 4 节）。
- 模型能力（输入模态 `input`、`contextWindow`、`maxTokens`）配置在 **Provider 的模型条目**（`providers[].models[]`）里，不进入 Target 权重/灰度；Agent 侧固定模型 `AGI` 的能力由启用路由的 Provider 模型推导（`input` 取交集、`contextWindow`/`maxTokens` 取最小值，无候选时回落默认值），由 Hub 生成 Agent 规格时下发给 DSH（见第 4、6 节）。
- 成员 DSH 容器由外部 Hub 生成规格时调用 `gatewayLlmEnv`（Hub 侧实现，不在本仓库）：`agentId = u<memberId>`（即 usage 的 `accountId`），`LLM_MODEL_CONFIG` 为固定模型 `AGI` 的模型能力 JSON，`LLM_GATEWAY_TOKEN` 为 per-agent HMAC token；容器内 DSH 的模型 provider 固定为 `wechat-gateway`（`openai-completions`，`apiKeyEnv=LLM_GATEWAY_TOKEN`）。
- Provider API Key 只出现在 Hub 的加密字段与网关拉取的配置快照里，不进入管理 API 响应、日志、Web 前端、Agent 规格、usage 事件或验证产物；Agent 容器不知道、也拿不到任何厂商密钥。
- Hub 不在自身进程中转发 LLM 流量，也不监听 LLM 端口。

### 共享契约与算法单一来源

跨组件重复的契约与算法统一放在仓库根目录 `contracts/`，由生成脚本与共享用例同步，不在 gateway / worker / web 中各自维护副本：

- `contracts/usage.json`：usage 事件字段、枚举（`status`、`pricePeriod`）与用量统计/查询类型（`UsageMetrics`、`UsageStats`、`UsageStatsQuery`、`UsageRecord` 等）的唯一来源。`node scripts/generate-contracts.mjs` 生成 `gateway/src/usage_event_generated.rs`、`usage-worker/src/usage-event.generated.ts`、`web/src/usage-stats.generated.ts`（含查询参数构造 `buildUsageStatsSearchParams`）；`node scripts/generate-contracts.mjs --check` 校验生成物是否与源定义一致（不一致即失败），已被根目录 `npm test` 执行。
- `contracts/peak-schedule.json`：`peakSchedule` 校验边界（时区偏移、星期/窗口/节假日数量与取值边界）的唯一来源，生成 `usage-worker/src/peak-schedule.generated.ts`、`contracts/peak-schedule.generated.ts` 与 `gateway/src/peak_schedule_contract_generated.rs`，供 usage-worker 与 Rust gateway 校验共同使用。
- `contracts/pricing.ts`：成本公式 `computeCostMicros`、高峰时段判定 `isPeak`、有效价格 `effectivePrices` / `effectivePricesForPeriod`、时钟/本地日期换算与 `peakSchedule` 解析校验规范化的唯一 TS 实现；生成副本到 `usage-worker/src/pricing.generated.ts`。Rust 网关的取价与校验实现通过 `contracts/pricing-vectors.json` 导出的 `gateway/src/pricing_vectors_generated.rs` 共享用例在 Rust 单测中逐项对齐（`clockVectors`、`peakVectors`、`priceVectors`、`scheduleValidationVectors`）。
- `contracts/routing.ts`：固定模型名 `FIXED_MODEL_NAME` 与镜像灰度桶 `rolloutBucketOf`（`sha256("AGENT_IMAGE:" + agentId)` 前 4 字节大端对 100 取模）的 TS 实现；模型路由由 gateway 按时间窗口随机加权选择。`contracts/pricing-vectors.json` 的 `rolloutVectors`/`tokenVectors` 同时被 TS 契约检查与 Rust 单测校验（Agent token 格式 `wr_<base64url(agentId)>.<base64url(HMAC-SHA256(secret, agentId))>`，Rust `auth.rs` 校验）。
- `contracts/toolchain-versions.json`：DSH、`dsh-wechat`、`dsh-live-compact` 与默认 Agent 镜像 tag 的唯一来源；生成 `web/src/toolchain-versions.generated.ts`，供控制台展示工具链版本。
- `scripts/contract-check.mjs`：用 `contracts/pricing-vectors.json` 校验 TS 规范实现与 Agent token 签发，与生成物检查一起由 `npm test` 运行；`usage-worker/test`、`web/test`、`gateway` Rust 单测继续覆盖各自组件行为。

## 2. 环境变量

| 组件 | 变量 | 默认 | 说明 |
|---|---|---|---|
| Hub | `LLM_GATEWAY_PUBLIC_BASE_URL` | 无（compose 默认 `http://gateway:8081/v1`） | 对 Agent 暴露的网关地址，含 `/v1`，如 `http://gateway:8081/v1`；`gatewayLlmEnv` 缺省报错 |
| Hub | `LLM_GATEWAY_AGENT_SECRET` | 无 | 签发/校验 Agent HMAC token 的共享密钥；`gatewayLlmEnv` 缺省报错 |
| Hub | `LLM_GATEWAY_TOKEN` | 无 | `/internal/gateway/config` 校验的 `x-gateway-token`；未配置时该接口返回 401 |
| Hub | `HUB_INTERNAL_TOKEN` | 无 | `/internal/usage/ingest` 校验的 `x-hub-internal-token`；未配置时该接口返回 401 |
| gateway | `HUB_CONFIG_URL` | 无 | 配置快照地址，如 `http://adapter:8080/internal/gateway/config` |
| gateway | `LLM_GATEWAY_TOKEN` | 无 | 拉取配置时发送的 `x-gateway-token` |
| gateway | `LLM_GATEWAY_AGENT_SECRET` | 无 | 校验 Agent token 的共享密钥 |
| gateway | `REDIS_URL` | `redis://redis:6379` | Redis 连接串 |
| gateway | `USAGE_STREAM` | `wechat:llm:usage:events` | usage Stream key |
| gateway | `PORT` / `HOST` | `8081` / `0.0.0.0` | 监听地址 |
| gateway | `CONFIG_POLL_INTERVAL_MS` | `2000` | 配置拉取间隔 |
| gateway | `ROUTING_WINDOW_MS` | `60000` | 路由时间窗口长度（毫秒）；每个窗口内按权重随机抽一次并在窗口内保持粘性，跨窗口重新随机；与 agentId 无关 |
| gateway | `UPSTREAM_CONNECT_TIMEOUT_MS` | `10000` | 上游连接超时 |
| gateway | `UPSTREAM_TIMEOUT_MS` | `300000` | 非流式上游总超时；流式响应头超时 |
| gateway | `UPSTREAM_STREAM_IDLE_TIMEOUT_MS` | 未设置时等于 `UPSTREAM_TIMEOUT_MS` | 流式响应体两次数据之间的空闲超时；超时中断流并记 `upstream_stream_timeout` |
| usage-worker | `REDIS_URL` | `redis://redis:6379` | Redis 连接串 |
| usage-worker | `USAGE_STREAM` | `wechat:llm:usage:events` | 消费的 Stream |
| usage-worker | `USAGE_GROUP` | `usage-compute` | 消费组 |
| usage-worker | `USAGE_CONSUMER` | `usage-worker-1` | 消费者名 |
| usage-worker | `HUB_INGEST_URL` | `http://adapter:8080/internal/usage/ingest` | 入账地址 |
| usage-worker | `HUB_INTERNAL_TOKEN` | 无 | 入账时发送的 `x-hub-internal-token` |
| usage-worker | `BATCH_SIZE` | `50` | 每批条数 |
| usage-worker | `BLOCK_MS` | `5000` | XREADGROUP 阻塞毫秒 |
| usage-worker | `CLAIM_IDLE_MS` | `60000` | XAUTOCLAIM 最小空闲毫秒 |
| usage-worker | `CLAIM_INTERVAL_MS` | `30000` | 回收旧 pending 的间隔 |
| usage-worker | `INGEST_RETRY_ATTEMPTS` | `5` | 单批失败重试次数（指数退避） |

Compose 中只有 Hub（`adapter` 服务）发布宿主端口 `8848`；Redis、gateway、usage-worker 都只在 `wechat-push_default` 内网可达。

## 3. Hub 数据表

- `llm_providers(id, name UNIQUE, display_name, base_url, api_key_enc, models, enabled, created_at, updated_at)`：`api_key_enc` 为 FieldCrypto（`MEMBER_ENC_KEY`）加密后的密文；`models` 为 Provider 下模型能力 JSON 数组 `[{ name, input, contextWindow, maxTokens }]`。
- `llm_models(id, alias UNIQUE, display_name, description, enabled, created_at, updated_at)`：内部仅保留唯一的固定模型行 `alias='AGI'`（`display_name='AGI'`），不再作为管理对象，也不存在用户可新建的别名。
- `llm_targets(id, model_id → llm_models(id) ON DELETE CASCADE, provider_id → llm_providers(id), upstream_model, effort, weight, enabled, input_price_per_m, output_price_per_m, cache_creation_price_per_m, cache_read_price_per_m, peak_input_price_per_m, peak_output_price_per_m, peak_cache_creation_price_per_m, peak_cache_read_price_per_m, peak_schedule, currency, price_version, created_at, updated_at)`：权重路由项；`effort` 为预定义 thinking level（见第 4 节）。`*_price_per_m` 为低峰（空闲）时段价格（也是未配置高峰价格时的回退值）；`peak_*_price_per_m` 为高峰时段价格（可空，NULL 表示高峰时段沿用低峰价格）；`peak_schedule` 为高峰时段规则 JSON 文本（NULL 表示全时段按低峰价格计费，结构见第 4 节）。
- `llm_usage(id, event_id UNIQUE, ts REAL, minute_ts INTEGER, account_id, model_alias, provider_name, upstream_model, target_id, routing_bucket, status, http_status, prompt_tokens, cache_creation_tokens, cache_read_tokens, completion_tokens, total_tokens, input_price_per_m, output_price_per_m, cache_creation_price_per_m, cache_read_price_per_m, price_period, currency, price_version, cost_micros, duration_ms, ttft_ms, error, endpoint, stream, created_at)`：`model_alias` 保留历史列名，值为请求的固定模型名 `AGI`（未知模型时为请求里的模型名）；`input_price_per_m` 等 4 个价格列为该事件实际采用的有效价格（高峰时段为高峰价格或回退后的低峰价格）；`price_period` 为 `'peak'` / `'off_peak'`（旧事件与未路由事件为 NULL）；`input_price_per_m`/`output_price_per_m`/`cache_creation_price_per_m`/`cache_read_price_per_m`/`currency`/`price_version`/`cost_micros` 是计价快照，Target 更新时 Hub 会按当前 Target 定价与该行记录的 `price_period` 重写该 Target 历史用量的价格/币种/版本并重算 `cost_micros`（`price_period` 保持不变；见第 4 节 Target）。
- `llm_usage_rollups(minute_ts, model_alias, provider_name, upstream_model, target_id, status, requests, prompt_tokens, cache_creation_tokens, cache_read_tokens, completion_tokens, total_tokens, cost_micros, updated_at, UNIQUE(minute_ts, model_alias, provider_name, upstream_model, target_id, status))`；Target 更新触发历史用量成本重算时同步重算受影响的分钟桶。
- `llm_usage_stats_rollups(minute_ts, account_id, model_alias, provider_name, upstream_model, target_id, status, price_period, currency, requests, priced_requests, prompt_tokens, cache_creation_tokens, cache_read_tokens, completion_tokens, total_tokens, cost_micros, duration_ms_sum, duration_ms_count, ttft_ms_sum, ttft_ms_count, max_duration_ms, min_ts, max_ts, updated_at)`：用量统计专用的分钟聚合表，保留 `usage/stats` 的分组维度、可加指标与极值；`usage` ingest 与 Target 定价重算时与 `llm_usage_rollups` 在同一事务内重算受影响分钟桶，启动迁移时若表为空而 `llm_usage` 非空则一次性回填（`minute_ts` 为空的历史行按 `ts` 折算分钟）。
- `llm_meta(key PRIMARY KEY, value)`：仅保留 `config_version`（整数，每次 Provider（含其 models）/Target 成功变更后 +1）；旧版本的 `model_config` 与 `default_model_id` 在迁移中删除。

`llm_targets`、`llm_providers`、`llm_usage`、`llm_usage_rollups` 与 `llm_usage_stats_rollups` 的迁移必须幂等：旧库缺少列时 `ALTER TABLE ... ADD COLUMN` 补齐；已有表的行保留；`llm_usage_stats_rollups` 在旧库缺表或为空且 `llm_usage` 有数据时启动回填，重复启动不重复回填。分时计费新增列：`llm_targets` 补 `peak_input_price_per_m`、`peak_output_price_per_m`、`peak_cache_creation_price_per_m`、`peak_cache_read_price_per_m`（REAL，可空）与 `peak_schedule`（TEXT，可空），旧 Target 取 NULL（全时段按原价格计费）；`llm_usage` 补 `price_period`（TEXT，可空），旧用量行保持 NULL（不回填）；`llm_usage_rollups` 结构不变。旧库升级到固定模型 `AGI` 的迁移：确保 `llm_models` 存在且仅存在 `alias='AGI'` 行（不存在则创建，`display_name='AGI'`、启用）；把 `llm_targets` 中所有旧 `model_id` 的既有 Target 归并到 `AGI` 行（保留权重、启停、价格与 provider 引用），随后删除其余 `llm_models` 行与 `llm_meta.default_model_id`；`llm_targets.effort` 缺失时补列，旧行取默认 `medium`；`llm_providers.models` 缺失时补列默认 `[]`；`models` 为缺失或空数组 `[]` 的 Provider 按该 Provider 现有 Target 的去重 `upstream_model` 回填模型条目（`input:["text"]`、`contextWindow:131072`、`maxTokens:8192`），已有非空 `models` 保留；删除 `llm_meta.model_config`。`ts` 秒为 `ts_ms / 1000`，`minute_ts = floor(ts / 60) * 60`。

## 4. Hub 管理 API

管理 API 不需要额外登录（沿用现有控制台模型），错误统一返回 `{ "ok": false, "error": "中文或英文简述" }`，并带 400/404/409 等状态码。所有响应都不含 Provider API Key 明文。

### Provider

- `GET /api/llm/providers` → `{ items: ProviderView[] }`
- `POST /api/llm/providers` `{ name, displayName?, baseUrl, apiKey, models, enabled? }` → `201 { ok: true, provider }`
- `GET /api/llm/providers/:id` → `{ provider }`
- `PUT /api/llm/providers/:id` `{ name?, displayName?, baseUrl?, enabled?, apiKey?, models? }` → `{ ok: true, provider }`
  - `apiKey` 省略 = 保持原值；`apiKey: ""` = 清空；非空字符串 = 替换。
  - `models` 省略 = 保持原值；提供则整体替换模型能力列表；若移除的模型仍被任一 Target 引用返回 `409`。
- `DELETE /api/llm/providers/:id` → `{ ok: true }`；被任一 target 引用时返回 `409`。

`ProviderView = { id, name, displayName, baseUrl, models: ProviderModelView[], enabled, hasApiKey, createdAt, updatedAt }`，`ProviderModelView = { name, input, contextWindow, maxTokens }`（`createdAt`/`updatedAt` 为 epoch 秒）。

校验：`name` 去空白后 1..64 字符、唯一（重复 409）；`baseUrl` 必须以 `http://` 或 `https://` 开头，保存时去掉末尾 `/`；创建时 `apiKey` 必填非空（去空白后），`"  "` 视为空；`models` 为 1..32 个模型条目的数组（创建时必填非空；更新时若提供也必须非空），每个条目：
- `name`：去空白后 1..128 字符，同一 Provider 内唯一（重复 400），即该 Provider 上游接口接收的模型名（Target 的 `upstreamModel`）。
- `input`：非空数组，元素只能为 `"text"` / `"image"`（去重），且必须包含 `"text"`；缺省 `["text"]`。
- `contextWindow`：`1..10000000` 的整数，缺省 `131072`；`maxTokens`：`1..1000000` 的整数，缺省 `8192`。
- `enabled` 默认 `true`。

### 固定模型 AGI 与生效能力

- 固定模型名：`AGI`；没有别名、没有默认模型，也没有新建/改名/删除模型的接口；模型能力不属于 AGI，而在各 Provider 的 `models` 中配置。已移除 `GET/POST/PUT/DELETE /api/llm/models*`、`GET/PUT /api/llm/default` 与 `PUT /api/llm/model`；旧库中的别名与 Target 由第 3 节迁移归并到 `AGI`。`GET /api/overview` 的 `llm` 不再返回固定模型，改为 Provider 卡片与累计用量，见下文「总览接口 `GET /api/overview`」。
- `GET /api/llm/model`（只读）→ `{ model: { name: "AGI", input: string[], contextWindow: number, maxTokens: number } }`，表示 Agent 侧固定模型 `AGI` 的**生效能力**，由当前可参与路由的 Target（`enabled=1` 且其 Provider `enabled=1`）的 Provider 模型推导：
  - 候选模型 = 这些 Target 的 `upstreamModel` 在所属 Provider `models[]` 中匹配到的条目。
  - `input` 为所有候选 `input` 的交集（按 `["text","image"]` 顺序）；`contextWindow` 与 `maxTokens` 分别取所有候选的最小值（保守值，保证任一命中路由都可承载）。
  - 无候选（无启用 Target/Provider 或模型未匹配）时回落默认值 `{ input: ["text"], contextWindow: 131072, maxTokens: 8192 }`。
  - 读取不修改 `config_version`；当由 Provider/Target 变更导致生效能力变化时，对应写接口成功返回前会递增 `config_version` 并调用 `agentRuntime.syncExistingSpecs()` 重写已有成员规格（`agent-watcher` 只重建规格变化的成员容器；微信登录态与 DSH 会话保留）。
- 该生效能力由 `gatewayLlmEnv` 写入 Agent 规格的 `LLM_MODEL_CONFIG`，下发给 DSH `llm-pi-ai` profile 的 `input`/`contextWindow`/`maxTokens`；模型能力不进入 Target 权重路由。

### Target

- `GET /api/llm/targets` → `{ items: TargetView[] }`（按 id 升序）
- `GET /api/llm/targets/:id` → `{ target: TargetView }`；不存在 404
- `POST /api/llm/targets` `{ providerId, upstreamModel, effort?, weight, enabled?, inputPricePerM?, outputPricePerM?, cacheCreationPricePerM?, cacheReadPricePerM?, peakInputPricePerM?, peakOutputPricePerM?, peakCacheCreationPricePerM?, peakCacheReadPricePerM?, peakSchedule?, currency?, priceVersion? }` → `201 { ok: true, target }`
- `PUT /api/llm/targets/:id`（字段同上，均可选）→ `{ ok: true, target }`
- `DELETE /api/llm/targets/:id` → `{ ok: true }`

`TargetView = { id, providerId, providerName, upstreamModel, effort, weight, enabled, inputPricePerM, outputPricePerM, cacheCreationPricePerM, cacheReadPricePerM, peakInputPricePerM, peakOutputPricePerM, peakCacheCreationPricePerM, peakCacheReadPricePerM, peakSchedule, currency, priceVersion, createdAt, updatedAt }`（`peakSchedule` 为规范化后的对象或 `null`）。

校验：`providerId` 必须是已有 Provider（不存在 400）；`upstreamModel` 去空白后 1..128 字符，且必须是该 Provider `models[]` 中已配置的模型名（否则 400 `Provider 未配置模型 ...`）；`effort` 必须是预定义 thinking level：`off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max` 之一（创建时缺省 `medium`，更新时省略保持原值，空串或其他值 400）；`weight` 为 0..1000000 的整数（必填，缺省报错）；`inputPricePerM`/`outputPricePerM`/`cacheCreationPricePerM`/`cacheReadPricePerM` 与 `peakInputPricePerM`/`peakOutputPricePerM`/`peakCacheCreationPricePerM`/`peakCacheReadPricePerM` 为 `null` 或非负有限数字（`undefined` 视为 null；负数/NaN 报 400；更新时省略保持原值，显式 `null` 清空）；`currency` 默认 `"USD"`（1..8 字符）；`priceVersion` 默认 `""`（≤64 字符）；`enabled` 默认 `true`。

缓存价格语义：`cacheCreationPricePerM` 为缓存创建（cache write）每百万 token 价格，`cacheReadPricePerM` 为缓存读取（cache hit）每百万 token 价格；两者为 `null` 时按 `inputPricePerM` 计费（见第 8 节成本公式）。高峰时段价格语义相同，仅高峰时段生效；高峰时段内某维度 `peak*` 为 `null` 时该维度回退到对应的低峰价格（缓存价格同理：`peakCacheCreationPricePerM ?? cacheCreationPricePerM`、`peakCacheReadPricePerM ?? cacheReadPricePerM`），若有效缓存价格仍为 `null`，第 8 节成本公式再按有效输入价格计费（即 `peakCacheCreationPricePerM ?? cacheCreationPricePerM ?? (peakInputPricePerM ?? inputPricePerM)`，缓存读取同理）。时段判定与逐维度取价规则见第 4.1 节与第 7 节。

#### 4.1 高峰时段规则 `peakSchedule`

- 校验边界定义在 `contracts/peak-schedule.json`，TS 解析/规范化与判定实现在 `contracts/pricing.ts`（Hub 使用生成副本）；Rust 网关使用生成的同一组边界常量，并通过 `contracts/pricing-vectors.json` 的共享向量测试与 TS 判定/取价保持逐项一致。
- `peakSchedule` 为 `null` 或对象（创建时省略或 `null` 即 `null`；更新时省略保持原值，显式 `null` 清空）。对象字段：
  - `utcOffsetMinutes`：必填整数，`-720..840`；本地时间 = UTC + `utcOffsetMinutes`（北京时间为 `480`）。
  - `weekdays`：必填，1..7 个不重复整数，取值 `0..6`（`0`=周日、`1`=周一 … `6`=周六）。
  - `windows`：必填，1..8 个 `{ start, end }`；`start` 为 `00:00..23:59` 的 `HH:MM`，`end` 为 `00:01..24:00` 的 `HH:MM`（允许 `24:00` 表示当天结束），且 `start < end`；区间按分钟半开 `[start, end)` 判定。
  - `holidays`：可选，0..366 个 `YYYY-MM-DD` 本地日期字符串（年份 `0001..9999` 的合法日历日期，不重复）；列出的日期全天按低峰计费，即使当天 `weekdays` 命中且有窗口覆盖。
  - `autoHolidays`：可选布尔值，省略或 `false` 表示手动维护 `holidays`；为 `true` 表示该 Target 的节假日跟随 Hub 自动同步的中国法定节假日（见 4.3 节），创建/更新时 Hub 用当前同步结果覆盖请求中的 `holidays`，后台刷新到新放假日历时自动更新该 Target 的 `holidays` 并递增 `config_version`。响应仅在 `true` 时返回该字段，`false` 与省略均不输出以保持旧结构。
- 规范化输出：`weekdays` 升序去重；`windows` 按 `start` 升序；`holidays` 升序去重；`utcOffsetMinutes` 为整数；`autoHolidays` 仅在 `true` 时输出。未知键忽略。
- 非法值返回 400，错误信息以 `peakSchedule.` 开头说明具体字段（如 `peakSchedule.utcOffsetMinutes 必须是 -720..840 的整数`、`peakSchedule.weekdays 必须是 1..7 个 0..6 的不重复整数`、`peakSchedule.windows 的结束时间必须晚于开始时间`、`peakSchedule.holidays 必须是合法的 YYYY-MM-DD 日期`、`peakSchedule.autoHolidays 必须是布尔值`）。
- 网关配置快照中的 `peakSchedule` 仍只包含 `utcOffsetMinutes`、`weekdays`、`windows`、`holidays` 四个字段（`autoHolidays` 不进入网关快照，网关只消费已展开的 `holidays` 日期列表）。
- 判定规则（事件 `ts` 为 epoch 毫秒）：`localMs = ts + utcOffsetMinutes * 60000`；`day = floor(localMs / 86400000)`；`minuteOfDay = floor((localMs - day * 86400000) / 60000)`；`weekday = ((day + 4) mod 7 + 7) mod 7`（1970-01-01 为周四）；本地日期由 `day` 换算；`isPeak = weekdays 包含 weekday && holidays 不包含本地日期 && windows 中任一窗口满足 startMin <= minuteOfDay < endMin`。
- 有效价格：`isPeak` 时对 4 个维度分别取 `peak*PricePerM ?? 基础价格`；非高峰时取基础价格。例如 `inputPricePerM` 为低峰缓存未命中输入价格，`peakInputPricePerM` 为高峰缓存未命中输入价格；`cacheReadPricePerM`/`peakCacheReadPricePerM` 对应缓存命中价格。

#### 4.2 计费预设 `GET /api/llm/pricing-presets`

- 无需鉴权，返回 `{ items: PricingPresetView[] }`（按 `id` 升序）。
- `PricingPresetView = { id, providerName, providerDisplayName, model, displayName, currency, inputPricePerM, outputPricePerM, cacheCreationPricePerM, cacheReadPricePerM, peakInputPricePerM, peakOutputPricePerM, peakCacheCreationPricePerM, peakCacheReadPricePerM, peakSchedule, priceVersion, note, sourceUrl }`。预设是一组只读的推荐计费配置（价格语义与第 4 节 Target 相同），控制台添加/编辑 Target 时可按 `model` 匹配上游模型后套用；服务端不自动改写 Target，套用结果以普通 Target 字段随创建/更新接口提交。
- 当前预设（DeepSeek，来源 <https://api-docs.deepseek.com/zh-cn/quick_start/pricing>，价格单位：人民币元 / 百万 token，缓存创建不单独计价，`cacheCreationPricePerM` 为 `null`）：
  - `id: "deepseek-flash"`，`model: "deepseek-flash"`，`displayName: "DeepSeek Flash"`：低峰 `inputPricePerM: 1`、`outputPricePerM: 4`、`cacheReadPricePerM: 0.02`；高峰 `peakInputPricePerM: 2`、`peakOutputPricePerM: 8`、`peakCacheReadPricePerM: 0.04`；`currency: "CNY"`。
  - `id: "deepseek-v4-pro"`，`model: "deepseek-v4-pro"`，`displayName: "DeepSeek V4 Pro"`：低峰 `inputPricePerM: 4.5`、`outputPricePerM: 13.5`、`cacheReadPricePerM: 0.15`；高峰 `peakInputPricePerM: 9`、`peakOutputPricePerM: 27`、`peakCacheReadPricePerM: 0.3`；`currency: "CNY"`。
  - 两者共用 `providerName: "deepseek"`、`providerDisplayName: "DeepSeek"`、`priceVersion: "deepseek-2026-12"` 与 DeepSeek 高峰时段规则：`utcOffsetMinutes: 480`、`weekdays: [1,2,3,4,5]`、`windows: [{ "start": "09:00", "end": "12:00" }, { "start": "14:00", "end": "18:00" }]`、`holidays` 为国务院 2026–2027 年放假安排中的放假日（2026 年 33 天、2027 年 29 天，共 62 天，均为 `YYYY-MM-DD`），作为预设固定快照与离线回退；控制台套用预设时会同时开启 `autoHolidays` 自动同步中国法定节假日，后续年度无需手动增补。`note` 说明：空闲时段价格为高峰时段价格的一半；高峰时段为北京时间周一至周五（不含中国法定节假日）09:00–12:00、14:00–18:00；其余时段（含周末与法定节假日全天）为空闲时段；节假日列表按已公布的 2026–2027 年安排配置，可在控制台开启自动同步中国法定节假日以免手动维护。

#### 4.3 中国法定节假日自动同步 `GET /api/llm/holidays/cn`

- 数据来源：`NateScarlet/holiday-cn`（按国务院办公厅放假安排整理的中国法定节假日 JSON）。Hub 按北京时间取上一年、当年与下一年，逐年在 `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/<year>.json` 拉取，失败时回退 `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/<year>.json`；只取 `isOffDay=true` 的放假日并按 `YYYY-MM-DD` 升序去重合并（未公布的年度 404 忽略，不覆盖已缓存的同年度数据；网络或格式错误年度保留上次数据）。内置回退列表为 2026–2027 年 62 天放假日（与计费预设一致）。
- 缓存与自动刷新：Hub 进程内存缓存 6 小时 TTL，并在进程启动时同步一次；`CN_HOLIDAY_SYNC_INTERVAL_MINUTES`（默认 `360`）控制后台定时刷新周期。每次得到非回退的最新日期后，Hub 在同一事务内更新所有 `peakSchedule.autoHolidays=true` 的 Target 的 `peakSchedule.holidays` 与 `updated_at`，仅在这些 Target 的节假日实际变化时递增 `config_version`，网关随后轮询到新快照并生效；`autoHolidays` 不写入网关快照。手动 Target（未开启 `autoHolidays`）的 `holidays` 不会被改动。
- 接口：`GET /api/llm/holidays/cn`（无需鉴权），可选 `?refresh=1`（或 `refresh=true`）强制立即刷新数据源；返回 `200 { calendar: CnHolidayCalendar }`：
  - `CnHolidayCalendar = { dates, years, source, sourceUrl, fetchedAt, stale, fallback, error }`。`dates` 为合并后的升序放假日；`years` 为包含的年度；`source` 为 `NateScarlet/holiday-cn`，`sourceUrl` 为项目地址；`fetchedAt` 为最近一次成功拉取时间（epoch 毫秒，回退列表为 `null`）；`stale=true` 表示本次刷新存在失败或正在沿用旧结果；`fallback=true` 表示从未成功拉取、当前使用内置回退列表；`error` 为失败说明或 `null`。
  - `fallback=false` 时，该接口会顺带把最新日期同步到 `autoHolidays=true` 的 Target（与后台刷新同一规则）。数据源不可用时接口仍返回 `200` 与回退或上次同步结果，不会清空已保存的 Target 节假日。
- 创建/更新 Target 时提交 `peakSchedule.autoHolidays=true`：Hub 使用当前同步结果（必要时立即刷新）替换请求中的 `holidays`，响应返回展开后的 `holidays` 与 `autoHolidays: true`。若当前仅有内置回退列表（`fallback=true`）且请求已带非空 `holidays`，则保留请求中的日期，避免用回退列表覆盖已同步的较新日期；请求未提供或为空时使用回退列表。`autoHolidays` 非布尔值返回 400。

定价重算语义：每次 `PUT /api/llm/targets/:id` 成功保存后，Hub 在同一数据库事务内把 `llm_usage` 中 `target_id` 等于该 Target id 的全部历史行按该 Target 当前定价重算：按每行记录的 `price_period` 取该 Target 更新后的当前价格（`peak` 行取 `peak* ?? 低峰价格`，`off_peak` 与旧格式 `NULL` 行取低峰价格；不按新规则重新判定历史时段，`price_period` 保持不变），把 `input_price_per_m`、`output_price_per_m`、`cache_creation_price_per_m`、`cache_read_price_per_m`、`currency`、`price_version` 更新为该行适用的当前值，并按第 8 节成本公式重算 `cost_micros`（Token 或必需价格缺失时为 `null`；原先未计价的行在价格补齐后计价，价格清空后转为未计价，缓存价格未配置时按输入价格计费）。重算使用集合式 SQL 更新，并按受影响分钟集合一次性重建 `llm_usage_rollups` 与 `llm_usage_stats_rollups`，不逐行、不逐分钟重复扫描。`target_id` 为空或其他 Target 的行不受影响；`provider_name`、`upstream_model`、`account_id`、`status`、Token 等非计价列保留事件原值。非定价字段变更的 PUT 也执行同一重算（结果幂等，可用于修复既有历史行）；重算失败与 Target 更新一起回滚，响应结构不变。`GET /api/llm/usage`、`GET /api/llm/rollups`、`GET /api/llm/usage/stats` 与 `GET /api/overview` 立即反映重算结果。

权重路由语义：同一 Provider、同一 `upstreamModel` 可以创建多条不同 `effort`（或相同 effort）的 Target，各自带权重；所有启用 Target 处于同一权重池。gateway 按时间窗口随机路由：把请求进入时的 Unix 毫秒按 `ROUTING_WINDOW_MS`（默认 `60000`）向下取整得到窗口序号；每个窗口内首次需要路由时从 OS 随机源取随机数，对启用权重总和取模得到 bucket，再按 Target `id` 升序累加权重，首个 `bucket < cumulative` 的 Target 命中。同一窗口内所有请求（无论 `agentId`）复用该次抽样，因此同一 Agent 在窗口内持续命中同一上游模型与 effort，跨窗口按权重重新随机；路由相关配置变化（启用 Target 的 id/权重列表或固定模型名变化）会在同一窗口内立即重新抽样。因而「同一 Provider 的同一模型 + 不同 effort」的权重决定各窗口流量落入各 effort 的比例，其他字段（价格、密钥、Provider 模型能力）不随权重隔离；权重的隔离维度只有 Provider + 模型 + effort。

### 总览接口 `GET /api/overview`

- 无需鉴权；控制台总览页约每 6 秒轮询一次。用量聚合直接读取 `llm_usage_stats_rollups`（不扫描 `llm_usage` 全表），并在数据库连接内复用 30 秒短 TTL 缓存；`ingest` 与 Target 定价重算成功后会立即失效缓存，因此写后读取仍反映最新结果。响应不含 Provider API Key，也不含固定模型字段。
- 响应 `200`：

```json
{
  "ok": true,
  "members": { "total": 1, "enabled": 1 },
  "agents": { "total": 1, "online": 0, "offline": 1 },
  "llm": {
    "providers": [
      {
        "id": 1,
        "name": "provider-a",
        "displayName": "Provider A",
        "enabled": true,
        "models": 2,
        "targets": 1,
        "usage": { "...": "UsageMetrics" }
      }
    ],
    "targets": 1,
    "usage": { "...": "UsageMetrics" },
    "unattributed": { "...": "UsageMetrics" }
  }
}
```

- `llm.providers` 按 Provider `id` 升序；每项 `id`/`name`/`displayName`/`enabled` 取自 Provider 当前配置，`models` 为该 Provider 配置的模型条目数，`targets` 为指向该 Provider 的 Target 数（含停用 Target），`usage` 为 `llm_usage.provider_name = name` 的行按 `UsageMetrics` 聚合（含停用 Provider 与已删除 Target 的历史用量）。
- `llm.targets` 为全部 Target 数（含停用）。
- `llm.usage` 为**全部** `llm_usage` 行的 `UsageMetrics` 聚合（含未路由 `provider_name IS NULL` 与历史 Provider 名不在当前配置中的行），即「总共用了多少」；`llm.unattributed` 为其中无法归属到当前任一 Provider 的行（`provider_name IS NULL` 或不等于当前任何 Provider 的 `name`）。
- 归属对账恒等式：`llm.usage.requests = Σ llm.providers[].usage.requests + llm.unattributed.requests`；Token、成本、已计价/未计价请求数与 `costByCurrency` 同样满足按 Provider 分组合计等于整体。控制台在 `llm.unattributed.requests > 0` 时显示简短对账提示。
- `UsageMetrics` 字段与口径同「用量统计接口」：`requests`、`ok`、`error`、`cancelled`、`promptTokens`、`cacheCreationTokens`、`cacheReadTokens`、`completionTokens`、`totalTokens`、`costMicros`、`costByCurrency`、`pricedRequests`、`unpricedRequests`、`avgDurationMs`、`avgTtftMs`、`maxDurationMs`、`lastTs`（毫秒）。空聚合为全 0，时长与 `lastTs` 为 `null`，`costByCurrency` 为空数组。
- 不再返回 `llm.model`（固定模型 `AGI` 不在总览展示）；Provider 的 `models` 只返回数量，不返回模型能力明细。`agents` 仍为已启用成员的 Agent 容器按需探测结果。

### 只读观测接口（附加）

- `GET /api/llm/usage?limit=50` → `{ items: UsageView[] }`（按 id 倒序，`eventId` 等使用 camelCase；默认 50，最大 1000）
- `GET /api/llm/rollups?limit=200` → `{ items: RollupView[] }`（按 `minuteTs` 倒序、再按聚合维度排序；默认 200，最大 5000）
- `GET /api/llm/usage/stats`：用量统计聚合接口，供控制台「用量统计」页使用，见下。

### 用量统计接口 `GET /api/llm/usage/stats`

所有查询参数均可选，非法参数返回 `400 { "ok": false, "error": "..." }`。

| 参数 | 说明 |
|---|---|
| `from` / `to` | epoch 毫秒，闭区间 `from <= ts*1000 <= to`；正有限数，`from` 不能晚于 `to` |
| `accountId` | 精确匹配 `account_id`（用户/Agent 账号标识） |
| `targetId` | 精确匹配 `target_id`（Target 模型标识，正整数） |
| `providerName` | 精确匹配 `provider_name` |
| `status` | `ok` / `error` / `cancelled` 之一 |
| `pricePeriod` | `peak` / `off_peak` 之一，精确匹配 `price_period` |
| `tzOffset` | 整数分钟，范围 `-840..840`，默认 `0`；语义同浏览器 `Date.prototype.getTimezoneOffset()`（UTC − 本地时间），用于把分钟/天桶对齐到本地时间 |
| `bucket` | `hour` / `day` / `auto`，默认 `auto`；`auto` 在所选范围（未指定范围时取筛选后数据最早/最晚 `ts`）跨度 ≤ 48 小时时按小时，否则按天 |
| `recent` | 最近请求明细条数，整数 `1..200`，默认 `50` |

响应 `200`：

```json
{
  "range": { "from": 1766419200000, "to": 1766505600000, "bucket": "hour", "tzOffset": -480 },
  "totals": {
    "requests": 12, "ok": 9, "error": 2, "cancelled": 1,
    "promptTokens": 100, "cacheCreationTokens": 30, "cacheReadTokens": 120, "completionTokens": 200, "totalTokens": 300,
    "costMicros": 500, "pricedRequests": 10, "unpricedRequests": 2,
    "costByCurrency": [{ "currency": "USD", "costMicros": 500, "pricedRequests": 10 }],
    "avgDurationMs": 123.4, "avgTtftMs": 45.6, "maxDurationMs": 1200,
    "errorRate": 0.1667, "lastTs": 1766490000000
  },
  "series": [
    { "bucketStart": 1766419200000, "requests": 3, "ok": 3, "error": 0, "cancelled": 0,
      "promptTokens": 10, "cacheCreationTokens": 2, "cacheReadTokens": 6, "completionTokens": 20, "totalTokens": 30, "costMicros": 50 }
  ],
  "byUser": [
    { "accountId": "u1", "memberId": 1, "memberNameMasked": "张*", "userUniqueId": "U-1001", "requests": 5, "ok": 5, "error": 0, "cancelled": 0,
      "promptTokens": 10, "cacheCreationTokens": 2, "cacheReadTokens": 6, "completionTokens": 20, "totalTokens": 30, "costMicros": 50, "costByCurrency": [], "pricedRequests": 4, "unpricedRequests": 1,
      "avgDurationMs": 900, "avgTtftMs": 120, "maxDurationMs": 1500, "lastTs": 1766490000000 }
  ],
  "byTarget": [{ "targetId": 7, "providerName": "deepseek", "upstreamModel": "deepseek-flash", "effort": "high", "modelAlias": null, "requests": 5, "...": "同 byUser 的指标字段" }],
  "byUserTarget": [{ "accountId": "u1", "memberId": 1, "memberNameMasked": "张*", "userUniqueId": "U-1001", "targetId": 7, "providerName": "deepseek", "upstreamModel": "deepseek-flash", "effort": "high", "modelAlias": null, "requests": 5, "...": "同 byUser 的指标字段" }],
  "byProvider": [{ "providerName": "deepseek", "upstreamModel": "deepseek-flash", "requests": 5, "...": "同 byUser 的指标字段" }],
  "byPricePeriod": [{ "pricePeriod": "peak", "requests": 2, "...": "同 byUser 的指标字段" }, { "pricePeriod": "off_peak", "requests": 3, "...": "同 byUser 的指标字段" }],
  "recent": ["UsageRecentRow[]：UsageView 字段 + effort（含 pricePeriod），按 ts 倒序、再按 id 倒序"],
  "facets": {
    "users": [{ "accountId": "u1", "memberId": 1, "memberNameMasked": "张*", "userUniqueId": "U-1001" }],
    "targets": [{ "targetId": 7, "providerName": "deepseek", "upstreamModel": "deepseek-flash", "effort": "high" }],
    "providers": ["deepseek"],
    "statuses": ["ok", "error"],
    "pricePeriods": ["peak", "off_peak"]
  }
}
```

- 采用同一组筛选条件对 `llm_usage` 实时聚合（与 `llm_usage_rollups` 的分钟桶口径一致），成本基于 `llm_usage` 当前计价快照与 `cost_micros`，Target 更新重算后立即生效；`facets` 取全量 `llm_usage` 中出现过的非空维度取值（`users` 来自 `account_id`；`targets` 来自非空 `target_id`，每个 Target 取最大 `id` 的一条 usage 行的 `provider_name`/`upstream_model`，`effort` 取当前 `llm_targets`，Target 已删除时为 `null`；`providers` 来自 `provider_name`；`statuses` 来自 `status`；`pricePeriods` 来自非空 `price_period`，按 `["peak", "off_peak"]` 顺序且只包含实际出现过的值），不受筛选与时间范围影响。
- 固定模型 `AGI` 成功路由的事件 `model_alias` 恒为 `AGI`（未知模型错误事件记录请求里的模型名，历史事件保留原值），不再作为「模型」统计维度；「模型」统计以 Target 模型（Provider + 上游模型 + effort）为单位：已路由事件按 `(target_id, provider_name, upstream_model)` 分组，`effort` 由当前 `llm_targets.effort` 按 `target_id` 匹配（Target 已删除时为 `null`），已路由行的 `modelAlias` 恒为 `null`；未路由事件（`target_id IS NULL`，如未知模型错误）按 `model_alias` 单独分组，`targetId`/`providerName`/`upstreamModel`/`effort` 为 `null`，`modelAlias` 保留请求里的模型名（请求未带模型名时为 `null`）。`modelAlias` 筛选参数已移除，改由 `targetId` 筛选 Target 模型。
- 指标字段：`requests` 为行数；`ok`/`error`/`cancelled` 为对应状态计数；`promptTokens`/`cacheCreationTokens`/`cacheReadTokens`/`completionTokens`/`totalTokens` 为 `SUM`（NULL 不参与求和，空集为 0；`promptTokens` 已包含缓存创建与缓存读取，`cacheCreationTokens`/`cacheReadTokens` 为其中缓存写入与缓存命中部分）；`pricedRequests = COUNT(cost_micros)`，`unpricedRequests = requests - pricedRequests`；`costMicros` 为 `SUM(cost_micros)`，`costByCurrency` 按 `COALESCE(currency,'')` 分币种列出已计价成本（跨币种不做汇率换算），`null` 币种记 `""`；`avgDurationMs`/`avgTtftMs` 为忽略 NULL 的平均值（无值为 `null`，保留 1 位小数）；`maxDurationMs` 为 `MAX(duration_ms)`；`lastTs` 为该组最大 `ts`（毫秒）；`errorRate = requests ? error / requests : 0`（保留 4 位小数）。
- `series` 按桶起始时间升序返回；桶起点为本地时间对齐后的 UTC 毫秒：`bucketStart = floor((ts*1000 - tzOffset*60000) / bucketMs) * bucketMs + tzOffset*60000`（`bucketMs` 为 3600000 或 86400000）。桶区间为 `[floor(from ?? 首个数据桶), floor(to ?? 最后数据桶)]`，有数据且区间桶数不超过 1000 时补零桶；无数据时 `series` 为空数组。
- `byUser` 按 `account_id` 分组（NULL 单独一组，`accountId: null`）；`byTarget` 按上述 Target 模型分组（未路由事件为 `targetId: null` 的单独分组）；`byUserTarget` 按 `(account_id, Target 模型分组)`；`byProvider` 仅按 `(provider_name, upstream_model)` 聚合（合并同一 Provider 与上游模型的多个 effort Target，不区分 `model_alias`，未路由事件为 NULL 分组）。`byPricePeriod` 按 `price_period` 分组（NULL 单独一组，`pricePeriod: null`）。排序统一按 `requests DESC, totalTokens DESC`，再按分组键升序（`byTarget` 依次按 `target_id, provider_name, upstream_model` 及未路由模型名，`byUserTarget` 在其前再加 `account_id`，`byPricePeriod` 按 `price_period`；SQLite 升序下 NULL 排在非 NULL 之前，未路由组不保证位于末尾）。
- `recent` 每项为 `UsageView` 字段加 `effort`（当前 Target 的 effort；未路由或 Target 已删除为 `null`），含 `pricePeriod`（`peak` / `off_peak` / `null`），`modelAlias` 保留事件原始值。
- 用户标签解析（`byUser`/`byUserTarget`/`facets.users`）：`accountId` 依次匹配成员 `user_unique_id`、成员平台账号 `extra_info.account_id`、`^u(\d+)$` 对应的成员 `id`；命中时返回 `memberId`、`userUniqueId` 与脱敏姓名 `memberNameMasked`（与通讯录展示一致；`^u(\d+)$` 与 Agent 容器的 `u<memberId>` 账号标识约定一致），未命中时三者均为 `null`。不返回明文姓名。
- 不返回 Provider API Key、Agent token 等敏感字段。
- 查询性能：整分钟区间读取 `llm_usage_stats_rollups`，起止时间不在整分钟边界时至多回查两个边界分钟的 `llm_usage` 原始行，保证与逐行聚合口径一致；`llm_usage` 在既有 `(ts)`/`(minute_ts)`/`(event_id)` 索引外新增 `(account_id, ts)`、`(target_id, ts)`、`(provider_name, ts)`、`(status, ts)`、`(price_period, ts)`、`(target_id)` 索引用于最近明细与 facets，`llm_usage_stats_rollups` 建有 `(minute_ts)` 及账号/Target/Provider/状态/计费时段与 `minute_ts` 的组合索引。相同查询参数的聚合结果与全量 facets 在进程内缓存最多 30 秒（最多 128 个查询结果），新用量 ingest 与 Target 定价重算成功后立即失效；用户标签与 Target effort 每次按当前配置解析，不进入缓存。

### 控制台「用量统计」页

- 左侧导航 `Gateway` 分组下新增「用量统计」独立页面，与「模型网关」并列。
- 顶部筛选：时间段预设（今日 / 近 24 小时 / 近 7 天 / 近 30 天 / 全部时间 / 自定义 `datetime-local` 起止时间）、用户、模型（Target 模型，按 `targetId` 筛选；下拉只切换筛选并保持当前维度）、状态、计费时段（全部时段 / 高峰时段 / 低峰时段，对应 `pricePeriod=peak|off_peak`）；时间段与筛选变化后重新请求 `GET /api/llm/usage/stats`（携带浏览器 `tzOffset`）。`targetId` 不随维度、用户、时间段、状态改变，仅选择「全部模型」或组件卸载重建时重置。
- 内容：整体（Overall）指标卡（请求数、成功率、总 Token、缓存 Token（创建/读取）、成本、平均耗时、平均 TTFT；标题旁的 info 图标提供口径说明 tooltip，其中明确总 Token = 输入 + 输出、输入已含缓存创建与缓存读取）、按时间桶的调用趋势图（可切换请求数 / Token / 成本；Token 模式按未缓存输入 / 缓存创建 / 缓存读取 / 输出堆叠；悬停或聚焦柱子显示该桶的请求、总 Token、输入拆分、缓存占输入与成本提示，不再依赖 SVG 原生 `<title>`）、统计维度切换（整体总览 / 按用户 / 按模型（Target 模型，展示 Provider + 模型 + effort）/ 用户 × 模型 / 上游模型（Provider + 上游模型，合并 effort）/ 按时段，Token 列头带口径 tooltip，Token 单元格展示入/出与缓存创建/读取）、最近请求明细（最近 N 条，模型列显示 Target 模型，未路由时显示请求模型名；路由列显示 Provider 与 effort，成本列下方显示计费时段标签：高峰时段 / 低峰时段，含缓存 token，Token 列头带口径 tooltip）。成本按币种展示，缺失成本不按 0 计价。
- 整体总览的「模型 Top 5」只对已路由的 Target 模型按请求数排行（未路由事件不参与 Top 5，但在「按模型」维度表中以「未路由」单独成组；表按请求数、Token 等排序，未路由组的位置由排序决定）；点击 Top 5 行按该 `targetId` 筛选并切到「按模型」，若 `targetId` 已是同值则只切换维度、不产生新请求。

## 5. Hub 内部接口

### GET /internal/gateway/config

- 鉴权：请求头 `x-gateway-token` 必须等于 `LLM_GATEWAY_TOKEN`，否则 401 `{ ok: false, error: "unauthorized" }`；未配置 token 时同样 401。
- 响应头 `Cache-Control: no-store`。
- 只返回 `enabled` 且 Provider 也 `enabled` 的 target；模型名固定为 `model: "AGI"`；`baseUrl` 为 Provider 的 `baseUrl`（网关在其后拼接 `/chat/completions` 等去掉 `/v1` 后的路径）；`apiKey` 为解密后的 Provider key（仅此内部接口可见）。

```json
{
  "version": 3,
  "model": "AGI",
  "targets": [
    {
      "id": 1,
      "providerId": 1,
      "providerName": "provider-a",
      "baseUrl": "http://provider-a:9001/v1",
      "apiKey": "<provider key>",
      "upstreamModel": "model-a-1",
      "effort": "high",
      "weight": 50,
      "enabled": true,
      "inputPricePerM": 0.15,
      "outputPricePerM": 0.6,
      "cacheCreationPricePerM": 0.2,
      "cacheReadPricePerM": 0.03,
      "peakInputPricePerM": 2,
      "peakOutputPricePerM": 8,
      "peakCacheCreationPricePerM": null,
      "peakCacheReadPricePerM": 0.04,
      "peakSchedule": {
        "utcOffsetMinutes": 480,
        "weekdays": [1, 2, 3, 4, 5],
        "windows": [{ "start": "09:00", "end": "12:00" }, { "start": "14:00", "end": "18:00" }],
        "holidays": ["2026-01-01"]
      },
      "currency": "USD",
      "priceVersion": "v1"
    }
  ]
}
```

- `peakInputPricePerM`/`peakOutputPricePerM`/`peakCacheCreationPricePerM`/`peakCacheReadPricePerM` 为 `null` 或非负有限数字；`peakSchedule` 为 `null` 或符合第 4.1 节结构的对象；旧快照缺少这些字段时按 `null` 处理。快照校验失败（含非法价格或非法 `peakSchedule`）时网关保留旧快照并限频告警。
- `version` 来自 `llm_meta.config_version`，每次成功变更配置后递增；无变更时必须保持稳定。
- `model` 恒为 `"AGI"`；Provider 模型能力变更导致的版本递增会出现在快照中，但网关不需要 `input`/`contextWindow`/`maxTokens`，快照不包含这些字段。
- 允许 `targets` 为空数组（网关对 `AGI` 返回 503）。停用的 target、停用 Provider 下的 target 不出现在快照中。

### POST /internal/usage/ingest

- 鉴权：请求头 `x-hub-internal-token` 必须等于 `HUB_INTERNAL_TOKEN`，否则 401；未配置 token 时同样 401。
- 请求体 `{ "events": [ NormalizedUsageEvent, ... ] }`；`events` 不是数组或单批超过 500 条返回 400。
- 逐条校验，单条非法不影响其他条：`eventId` 非空字符串；`status` ∈ `ok|error|cancelled`；`ts` 为有限正数（epoch 毫秒）；数值型字段为 `null` 或非负有限数字（`costMicros` 为非负整数或 null）；`stream` 为布尔或 null；字符串字段为字符串或 null；`pricePeriod` 为 `null` 或 `peak`/`off_peak`（其他值该条 `invalid`）。非法条目的 `results` 状态为 `invalid` 并带 `error`。
- 幂等：`event_id` 已存在的条目返回 `duplicate`，不更新原记录、不重复计入 rollup；新条目 `accepted` 并插入。
- 事务：插入与受影响分钟桶的 rollup 重算在同一事务内完成。重算方式：对每个受影响的 `minute_ts`，删除 `llm_usage_rollups` 中该分钟的旧行，再从 `llm_usage` 按 `(model_alias, provider_name, upstream_model, target_id, status)` 聚合写回（空值维度在 rollup 中记为 `''`/`0`；`prompt_tokens`/`cache_creation_tokens`/`cache_read_tokens`/`completion_tokens`/`total_tokens`/`cost_micros` 取 `SUM`，NULL 不参与求和，空桶求和为 0；`requests = COUNT(*)`）。
- 响应 `200`：

```json
{
  "ok": true,
  "accepted": 1,
  "duplicates": 0,
  "invalid": 0,
  "results": [
    { "eventId": "evt-1", "status": "accepted" },
    { "eventId": "evt-1", "status": "duplicate" }
  ],
  "resultsById": { "evt-1": "duplicate" }
}
```

  `results` 与请求顺序一致；`resultsById` 中同一 `eventId` 在批内重复出现时以最后一次处理结果为准；带可用 `eventId` 的非法条目也写入 `resultsById`（`invalid`），缺少 `eventId` 的非法条目只出现在 `results`（`eventId: null`）。空 `events` 返回 `{ ok: true, accepted: 0, duplicates: 0, invalid: 0, results: [], resultsById: {} }`。

## 6. Agent token 与 gatewayLlmEnv

- Token 格式：`wr_<base64url(agentId)>.<base64url(HMAC-SHA256(secret, agentId))>`，Base64URL 无填充（`=` 去掉）；`agentId` 按 UTF-8 字节交给 HMAC。
- `LLM_GATEWAY_AGENT_SECRET` 同时配置在 Hub 与 gateway 上。
- `gatewayLlmEnv` 在 `server/src/llm-gateway-env.ts` 导出，由 Agent 规格生成流程（`server/src/agent.ts` 的 `buildEnv`）调用：
  - `signAgentToken(agentId: string, secret: string): string`
  - `gatewayLlmEnv(options: { accountId: string; modelConfig?: ModelCapabilityConfig; baseUrl?: string; secret?: string }): { LLM_GATEWAY_URL: string; LLM_MODEL_CONFIG: string; LLM_GATEWAY_TOKEN: string }`
  - `baseUrl` 缺省读 `LLM_GATEWAY_PUBLIC_BASE_URL`，`secret` 缺省读 `LLM_GATEWAY_AGENT_SECRET`；`modelConfig` 由 `AgentRuntime` 传入 `LlmRegistry.getModelConfig()`（由启用路由的 Provider 模型推导的 AGI 生效能力，无候选时 `{ name: "AGI", input: ["text"], contextWindow: 131072, maxTokens: 8192 }`）；`accountId` 为空/含空白/超过 128 字符、`baseUrl`/`secret` 缺失、模型能力非法时抛 `LlmConfigError`，错误信息明确指出缺什么。
  - 返回对象只包含网关 URL、固定模型名与模型能力 JSON、Agent token，绝不包含 Provider key。
- `LLM_GATEWAY_URL` 去掉末尾 `/`；`LLM_MODEL_CONFIG` 为 `{ "name": "AGI", "input": ["text"], "contextWindow": 131072, "maxTokens": 8192 }` 的 JSON 字符串，其中 `name` 恒为 `AGI`。Agent 规格写入 `LLM_GATEWAY_URL`、`LLM_MODEL_CONFIG`、`LLM_GATEWAY_TOKEN` 三个变量（不再写入 `LLM_MODEL_ALIAS`；旧规格由 Hub 启动/配置变更时的 `syncExistingSpecs()` 重写），`agent/start.mjs` 用它们初始化 DSH profile 的 `wechat-gateway` provider 与默认模型（模型 id/name 恒为 `AGI`，不采用 `LLM_MODEL_CONFIG.name` 的其他值；`input`/`contextWindow`/`maxTokens` 取 `LLM_MODEL_CONFIG`；`reasoningEfforts: false` 使 Agent 不发送 effort）。

## 7. Gateway 行为（gateway/）

- `GET /health`（无鉴权）→ `200 { ok: true, configLoaded, configVersion, uptimeMs }`。
- `GET /v1/models`（需 Bearer 鉴权）→ `200 { object: "list", data: [ { id: "AGI", object: "model", created: <unix秒>, owned_by: "wechat-push" } ] }`，只列出快照中的固定模型 `AGI`；配置尚未加载时返回空列表 `data: []`。
- `POST /v1/chat/completions`（需 Bearer 鉴权）：
  - 只允许原样等于 `/v1/chat/completions` 的路径；其他 `/v1/*` 路径（如 `/v1/embeddings`、`/v1/files`、包含 `..`、`%2e%2e`、多余尾斜杠或额外段的路径）与其他方法统一返回 `404`/`405`，不转发到上游，也不产生 usage 事件。查询串允许并原样转发。
  - 鉴权失败或缺失 → `401 { error: { message: "invalid api key", type: "authentication_error" } }`；鉴权在解析/路由前完成。401 不产生 usage 事件。
  - 配置尚未加载 → `503`；请求体不是 JSON 对象或 `model` 不是字符串 → `400`；`model` 不等于快照的固定模型名 `AGI` → `404 { error: { message: "unknown model: <model>", type: "invalid_request_error" } }`。
  - 路由：取快照中已启用的 target（按 `id` 升序；停用 target 不参与，权重为 0 的启用 target 不占 bucket），`total = Σ weight`；`total <= 0` → `503 { error: { message: "no enabled targets", type: "server_error" } }`；窗口序号 `window = floor(nowMs / ROUTING_WINDOW_MS)`（`ROUTING_WINDOW_MS` 为正整数，默认 `60000`）。对每个 `(window, snapshot.model, 启用 target 的 id/weight 列表)` 首次路由时生成随机 `bucket = random_u64 % total`（随机源为 UUID v4，不依赖 `agentId`），并按 id 顺序累加权重，首个 `bucket < cumulative` 的 target 命中；同一窗口内跨 Agent、跨请求复用该 target 与 bucket，跨窗口重新抽样；事件中 `routingBucket = bucket`（属于该窗口的抽样桶）。
  - 改写：请求 JSON 的 `model` 改为 `target.upstreamModel`；`effort` 由命中的 target 决定：`target.effort === "off"` 时删除请求 JSON 中的 `reasoning_effort` 字段，否则设置 `reasoning_effort = target.effort`（覆盖调用方传入值；Agent 本身不发送 effort）；其余字段保持不变；转发到 `{baseUrl}{去掉 /v1 前缀的路径}`（如 `http://p:9001/v1` + `/v1/chat/completions` → `http://p:9001/v1/chat/completions`），保留原始查询串。到达上游的 Authorization 始终是命中的 Provider key，不是 Agent token 或调用方传入的任何密钥。
  - 转发请求头：删除 `authorization`、`host`、`content-length`、`connection`、`accept-encoding`、`transfer-encoding`、`keep-alive`、`proxy-*`、`upgrade`、`te`、`trailer`，再设置 `authorization: Bearer <provider apiKey>`；其余头（如 `content-type`、`accept`、业务自定义头）原样转发。Provider 不得看到 Agent token。
  - 响应：状态码与响应体逐字节透传（SSE 不缓冲、逐块 flush），去掉 hop-by-hop 与 `content-length` 头；不修改响应体。
  - 超时：非流式请求在 `UPSTREAM_TIMEOUT_MS` 内限制整个上游请求（连接、响应头与响应体）；流式请求在 `UPSTREAM_TIMEOUT_MS` 内等待上游响应头，收到响应头后由 `UPSTREAM_STREAM_IDLE_TIMEOUT_MS` 限制相邻两次响应体数据之间的空闲时间。连接失败或超时 → `502 { error: { message: "upstream request failed", type: "upstream_error" } }`；流式响应头已返回后发生空闲超时则中断流（客户端读流失败），usage 事件仍记录该次请求。上游非 2xx 原样透传状态和响应体。
  - usage 解析：非流式解析响应 JSON 的 `usage`；流式逐行解析 `data: {...}` 中的 `usage`。缺失字段记 `null`，不补 0。`error` 字段为安全的短错误码/短语（如 `unknown_model`、`no_enabled_targets`、`upstream_request_failed`、`upstream_http_500`、`upstream_stream_error`、`upstream_stream_timeout`、`upstream_response_error`、`client_disconnected`），不得包含 key/token/响应体内容。
  - 分时计价：`UsageGuard` 在请求进入时取 `ts = 当前 Unix 毫秒`（即事件 `ts`），按命中的 `target.peakSchedule` 与第 4.1 节规则判定 `isPeak`；事件中的 `inputPricePerM`/`outputPricePerM`/`cacheCreationPricePerM`/`cacheReadPricePerM` 写入该时刻实际生效的价格（`isPeak` 时逐维度 `peak* ?? 基础价格`，否则基础价格），`pricePeriod` 写入 `"peak"`（`isPeak`）或 `"off_peak"`（非 peak 或未配置 `peakSchedule`）；未命中路由（未知模型、无启用 target 等）的事件 `pricePeriod` 为 `null`，价格字段保持 `null`。`currency`、`priceVersion` 原样取自该 target。
  - usage 字段归一：
    - `completionTokens`：`completion_tokens`，否则 `output_tokens`。
    - `cacheReadTokens`（缓存读取 / 缓存命中）：依次取 `cache_read_input_tokens`、`prompt_tokens_details.cached_tokens`、`prompt_cache_hit_tokens`；都不存在为 `null`。
    - `cacheCreationTokens`（缓存创建 / 缓存写入）：取 `cache_creation_input_tokens`；否则取 `cache_creation.ephemeral_5m_input_tokens` 与 `cache_creation.ephemeral_1h_input_tokens` 中已出现数字字段之和；都不存在为 `null`。
    - `promptTokens`（输入总量，包含缓存创建与缓存读取）：
      - 存在 `prompt_tokens` 时：默认取 `prompt_tokens`（OpenAI / OpenRouter 约定已包含缓存）；若 `prompt_cache_hit_tokens` 与 `prompt_cache_miss_tokens` 都存在数字值（DeepSeek 风格），取 `max(prompt_tokens, prompt_cache_hit_tokens + prompt_cache_miss_tokens + (cacheCreationTokens ?? 0))`（DeepSeek 的 `prompt_tokens` 等于两者之和，但上游若只把未命中计入 `prompt_tokens` 也能得到总量）；否则若 `cacheCreationTokens + cacheReadTokens > prompt_tokens`，按 `prompt_tokens + cacheCreationTokens + cacheReadTokens` 计（上游 `prompt_tokens` 未含缓存）。
      - 否则存在 `input_tokens` 时（Anthropic 风格，`input_tokens` 不含缓存）取 `input_tokens + cacheCreationTokens + cacheReadTokens`。
      - 否则若 `prompt_cache_hit_tokens` 与 `prompt_cache_miss_tokens` 都存在数字值，取 `prompt_cache_hit_tokens + prompt_cache_miss_tokens + (cacheCreationTokens ?? 0)`。
      - 都不存在为 `null`。
    - `totalTokens`：`promptTokens` 与 `completionTokens` 都存在时取二者之和（缓存 token 已含在 `promptTokens` 中，不重复累加）；否则取上游 `total_tokens`（非数字则 `null`）。
    - `cacheCreationPricePerM` / `cacheReadPricePerM`：按本节分时取价规则写入该时刻实际生效的缓存价格（`peakCache*PricePerM ?? 低峰缓存价格`），未命中事件为 `null`；有效缓存价格仍为 `null` 时由 usage-worker 成本公式回退到有效输入价格（见第 8 节）。
    - 流式多块 `usage` 合并时只覆盖出现过的字段，缺失字段保留之前的值；客户端断开且未观察到错误时，`promptTokens`、`cacheCreationTokens`、`cacheReadTokens`、`completionTokens`、`totalTokens` 一并置 `null`。
  - `ttftMs`：从收到请求到收到上游响应体第一个字节的毫秒数；无响应体（连接失败等）为 `null`。`durationMs`：从收到请求到响应结束/断开/失败的毫秒数。
  - 状态：上游 2xx 且未观察到错误与空闲超时 → `ok`；上游非 2xx、连接失败、响应中出现 `error` 或流式空闲超时 → `error`；客户端在响应体传输完成前断开且未观察到错误 → `cancelled`。
  - 每个通过路径白名单与鉴权、进入路由的 `POST /v1/chat/completions` 请求都产生一条 usage 事件，包括未知模型、上游失败与客户端断开；`/v1/models`、`/health`、401 与非白名单路径不产生事件。
  - 事件通过后台任务 `XADD <USAGE_STREAM> * event <JSON>` 写入；Redis 连接或写入失败只记日志，不影响请求响应。
  - 配置轮询：启动后立即拉取，之后每 `CONFIG_POLL_INTERVAL_MS` 拉取；成功则原子替换快照（`ArcSwap`/`RwLock<Arc<_>>`），失败保留旧快照并限频告警；响应体合法性校验失败同样保留旧快照。
  - 构建：`gateway/.cargo/config.toml` 仅保留 `resolver.incompatible-rust-versions = fallback`，依赖从官方 crates.io 索引与下载源获取（`Cargo.lock` 保留 canonical crates.io 源）；`gateway/Dockerfile` 构建时复制 `.cargo`。此前使用 `rsproxy.cn` 稀疏镜像，因其 crate 下载持续 502/504 导致 CI 与部署无法完成而切回官方源。
  - 日志只写 stderr，不得输出 Authorization、Agent token、Provider key、完整请求/响应体。
  - SIGTERM/SIGINT 优雅退出。

## 8. Usage 事件（gateway → Redis → usage-worker → Hub）

事件字段与枚举以 `contracts/usage.json` 为唯一来源，`gateway/src/usage_event_generated.rs`、`usage-worker/src/usage-event.generated.ts` 与 `server/src/usage-event.generated.ts` 均由 `node scripts/generate-contracts.mjs` 生成；下方为便于阅读的完整字段示例。

```json
{
  "eventId": "0f8c9b1e-8d9a-4c5e-9b0a-2f1d3c4b5a69",
  "ts": 1766490000000,
  "accountId": "u0001",
  "modelAlias": "AGI",
  "providerName": "provider-a",
  "upstreamModel": "model-a-1",
  "targetId": 1,
  "routingBucket": 37,
  "status": "ok",
  "httpStatus": 200,
  "promptTokens": 100,
  "cacheCreationTokens": 10,
  "cacheReadTokens": 60,
  "completionTokens": 20,
  "totalTokens": 120,
  "inputPricePerM": 0.15,
  "outputPricePerM": 0.6,
  "cacheCreationPricePerM": 0.2,
  "cacheReadPricePerM": 0.03,
  "pricePeriod": "peak",
  "currency": "USD",
  "priceVersion": "v1",
  "durationMs": 1234,
  "ttftMs": 120,
  "error": null,
  "endpoint": "/v1/chat/completions",
  "stream": true
}
```

- `pricePeriod` 为 `"peak"` / `"off_peak"` / `null`：命中路由的事件按第 7 节分时计价规则写入，未命中路由的事件为 `null`。
- `ts` 为 epoch 毫秒；`eventId` 为 UUID v4。
- `promptTokens` 为输入总量（包含缓存创建与缓存读取）；`cacheCreationTokens`、`cacheReadTokens` 为其中的缓存写入与缓存命中部分，均为 `null` 或非负整数；`totalTokens = promptTokens + completionTokens`。
- 成功路由事件的 `modelAlias` 为固定模型名 `AGI`（保留字段名兼容用量统计）；未知模型事件的 `modelAlias` 为请求里的模型名。
- 命中路由事件的 `routingBucket` 为该请求所属路由时间窗口的抽样权重桶（`0..启用权重总和-1`）；同一窗口内的事件共享同一 `routingBucket` 与 `targetId`。
- 流式事件由网关在请求结束（完成、上游失败或客户端断开）后写入；未命中数据（未知模型、无启用 target 等）的 `providerName`/`upstreamModel`/`targetId`/`routingBucket`/token/价格字段为 `null`。
- Redis 消息只有一个字段 `event`，值为上述 JSON 字符串。usage-worker 兼容单字段 `event`/`data`/`payload`（内容为 JSON），也兼容直接使用字段键值构造对象。

### usage-worker 归一与成本

- 输入消息解析为对象后：
  - `eventId` 必须为非空字符串（去空白后），否则该消息为非法消息：记告警并 ACK（不进入 Hub，不无限重试）。
  - `status` 必须是 `ok|error|cancelled`，否则非法消息，同上。
  - `ts`：有限正数则保留（毫秒）；否则用当前 `Date.now()` 作为 fallback。
  - `accountId`、`modelAlias`、`providerName`、`upstreamModel`、`currency`、`priceVersion`、`error`、`endpoint`：字符串去空白；空串或非字符串 → `null`。
  - `pricePeriod`：仅 `"peak"` / `"off_peak"` 保留，其他值（含空串、非字符串）→ `null`。
  - `targetId`、`routingBucket`、`httpStatus`、`promptTokens`、`cacheCreationTokens`、`cacheReadTokens`、`completionTokens`、`totalTokens`、`durationMs`、`ttftMs`：非负整数才保留，否则 `null`（不把缺失/非法写成 0）。
  - `inputPricePerM`、`outputPricePerM`、`cacheCreationPricePerM`、`cacheReadPricePerM`：非负有限数字才保留，否则 `null`。
  - `stream`：布尔或 `null`。
  - 分时计费由网关完成取价：worker 只按事件携带的有效价格计算 `costMicros`（不重新判定时段、不读取 Target 配置）；事件 `pricePeriod` 原样透传。
  - `costMicros`：唯一实现为 `contracts/pricing.ts` 的 `computeCostMicros`（worker 使用生成副本，Hub 重算与 flow 复用同一公式）；当且仅当 `promptTokens`、`completionTokens`、`inputPricePerM`、`outputPricePerM` 都为非 null 时计算，否则 `null`：
    - `uncachedPromptTokens = max(0, promptTokens - (cacheCreationTokens ?? 0) - (cacheReadTokens ?? 0))`
    - `effectiveCacheCreationPrice = cacheCreationPricePerM ?? inputPricePerM`
    - `effectiveCacheReadPrice = cacheReadPricePerM ?? inputPricePerM`
    - `costMicros = Math.round(uncachedPromptTokens * inputPricePerM + completionTokens * outputPricePerM + (cacheCreationTokens ?? 0) * effectiveCacheCreationPrice + (cacheReadTokens ?? 0) * effectiveCacheReadPrice)`
    - 缓存价格未配置时按输入价格计费，因此未配置缓存价格的事件成本等价于 `round(promptTokens * inputPricePerM + completionTokens * outputPricePerM)`。
- 输出事件字段与第 8 节相同，额外带 `costMicros`。只向 Hub 发送合法事件。
- 新事件仍按网关携带的价格快照与 usage-worker 计算结果入账；已有历史用量在 Target 更新时由 Hub 使用同一成本公式按 Target 当前定价重算（见第 4 节 Target 与第 3 节 `llm_usage`）。

### usage-worker 消费语义

- 启动时 `XGROUP CREATE <USAGE_STREAM> <USAGE_GROUP> 0 MKSTREAM`（已存在忽略 `BUSYGROUP`），因此 worker 启动前进入 Stream 的事件会在启动后补齐。
- 主循环：先 `XREADGROUP GROUP <group> <consumer> COUNT <batch> BLOCK <blockMs> STREAMS <stream> >` 读新事件；每 `CLAIM_INTERVAL_MS` 用 `XAUTOCLAIM <stream> <group> <consumer> <claimIdleMs> 0 COUNT <batch>` 回收空闲超过阈值的 pending 消息。
- 对一批合法事件 `POST HUB_INGEST_URL`，带 `x-hub-internal-token` 与 `content-type: application/json`：
  - 2xx：ACK 本批所有消息（含非法消息），记录日志。
  - 非 2xx 或网络错误：不 ACK；按指数退避重试同一批（最多 `INGEST_RETRY_ATTEMPTS` 次）。仍失败则保留为 pending（不 ACK），继续消费，等待 `XAUTOCLAIM` 回收后重试，确保失败不丢。
- 收到 SIGTERM/SIGINT 后停止读取，完成当前批处理后退出。

## 9. 验证与证据

- 根目录 `npm test`：契约生成物一致性检查（`scripts/generate-contracts.mjs --check`）+ 共享契约用例（`scripts/contract-check.mjs`）+ Web 单测 + usage-worker 单测。
- 根目录 `npm run build`：Web、usage-worker 构建。
- 根目录 `npm run test:gateway`：Rust gateway 单测与共享契约向量（优先使用本地 `cargo test --locked`，无 cargo 时回退 Docker `rust:1.85-bookworm`）。
- 根目录 `npm run lint`：PFK 禁止注释检查。
- 根目录 `npm run verify -- run --feature stack`：按 `verify.config.json` 顺序执行契约、测试、构建、gateway 单测与 lint，产出 `.task/evidence/<run-id>/manifest.json`，`verdict=pass` 且 `git_sha` 等于当前提交；GitHub Actions 在每次分支推送与 PR 上运行同一套验证。
- 上述自动化检查均使用 mock Provider 与内存/本地替身，不访问真实 Provider，也不需要真实密钥；完整平台流程（真实 Hub、Redis 容器、usage-worker 容器与 gateway 容器联动）在调用方仓库验证。
