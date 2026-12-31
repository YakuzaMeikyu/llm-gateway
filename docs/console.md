# 管理台页面与交互手册

> 文档状态：手册（当前管理台页面与操作说明；网关与用量接口契约见 [llm-gateway.md](llm-gateway.md)；Hub 与成员 Agent 侧契约由外部仓库维护）

## 页面总览

- **主题切换**：顶栏右侧提供紧凑的纯图标「深色 / 浅色」切换按钮（月亮/太阳图标，带无障碍名称），切换时以按钮位置为圆心做圆形揭示过渡动画（`document.startViewTransition` + `clip-path`，不支持时回退颜色过渡；系统开启「减少动态效果」时直接切换）；深色主题为 DeepSeek Harness 风格（近黑底、蓝色光晕、白色胶囊主按钮、琥珀强调），浅色主题参照 deepseek.com（天空蓝渐变网格底、白色卡片、品牌蓝胶囊主按钮、浅色侧栏）；偏好保存在浏览器 `localStorage`（键 `wechat-push-theme`，默认深色），字体自托管（DM Sans / Host Grotesk / Fragment Mono，见 `web/public/fonts/LICENSE.md`）；侧栏底部只保留服务状态，不再显示 Node 26 文案；进入容器时的穿透隧道/鲸鱼点阵动画与会话顶栏、提示条同步应用主题色（深色：近黑蓝光底 + 琥珀点阵；浅色：天空蓝网格底 + 品牌蓝点阵），并随 `data-theme` 变化重绘
- **总览**：Agent 容器在线/离线（按需探测已启用成员的容器 `/health`）、成员数量、模型网关累计用量（请求 / Token / 成本 / 最近调用，含已计价与未计价提示以及对未归属历史/未路由用量的对账提示）与各 Provider 卡片（模型数 / 权重 Target 数 / 请求 / Token / 成本 / 最近调用，点击进入模型网关）
- **容器穿透**：按成员展示 Agent 容器卡片（在线/离线、DSH Web 就绪、微信状态、会话/技能/探测时延），点击可穿透卡片后在控制台内全屏打开该容器内的 DSH 页面（类似云控制台 Web 终端入口，但呈现完整可视化界面）；会话顶栏支持返回容器列表、刷新、全屏与新标签打开，容器离线时给出提示并自动重连探测，支持 `#/penetrate/<memberId>` 深链。容器卡片带状态呼吸、鼠标跟随高光与倾斜动效，全站补充环境光、页面入场与侧栏/顶栏微动效（遵循 `prefers-reduced-motion`）
- **通讯录**：成员主档、平台账号、待挂接、微信绑定（含扫码二维码、刷新/取消/解绑）与简道云通讯录同步；标签页为「成员 / MCP 服务」；「成员 → 配置」抽屉保留「基本信息 / MCP 服务」，基本信息中的「执行权限 → 启用完全权限」开关默认关闭，开启后成员规格写入 `DSH_PERMISSION_MODE=danger-full-access` 并重建容器，成员列表显示「完全权限」徽标；「MCP 服务」选择成员后配置其个人 MCP（与成员抽屉共用同一面板），卡片 URL 以短形式展示并支持一键复制完整 URL；面板提供「配置比对」（`GET /api/mcp/compare`）按服务名合并展示平台生效配置与 Agent 容器运行期 DSH 配置，标记一致/冲突（URL、Headers、传输或参数不同/Agent 同名重复）/仅平台/仅 Agent/无法比对，并支持直接删除平台侧配置或 Agent 侧配置（`POST /api/mcp/agent/delete`）；Skill 与插件的安装配置不在通讯录中，改到市场卡片详情页完成
- **Skill 市场**：独立入口的卡片列表 + 详情页；详情页内选择成员 Agent 安装/卸载与固定生效版本、查看版本历史与设为当前版本/对比 diff、配置按成员灰度（候选版本 + canary 成员、提升为稳定）与投放事件时间线、编辑/删除技能、导入压缩包与新建自定义技能；支持深链 `#/market/skills/<key>`
- **插件市场**：独立入口的卡片列表 + 详情页；展示随 Agent 镜像预装的插件（`dsh-wechat`、`dsh-live-compact`）及能力说明，支持深链 `#/market/plugins/<key>`；不包含样例插件，也不提供前端演示安装
- **版本信息**：独立入口（侧栏 System）；展示 Git 同步服务状态与统计、Git 仓库列表、版本快照（commit、ref、tree digest、文件数、SKILL.md 解析与已关联 Skill 版本）、镜像发布记录与已关联 Git 来源的 Skill 版本列表；页面只保留展示与操作按钮，所有提交型操作通过分步浮窗完成：「注册 Git 仓库」三步浮窗（URL 自动生成名称，类型/ref/轮询间隔下拉，ref 与轮询可自定义）、「同步生成快照」两步浮窗（仓库与 ref 下拉，仓库卡片「立即同步」预选该仓库）、「导入为 Skill 版本」两步浮窗（版本号默认沿用 `SKILL.md`/已导入版本，可自定义；改动说明自动带入）、「登记发布记录」四步浮窗（从已有快照下拉带入 commit、从当前镜像/已有发布记录下拉复用镜像名与 digest、固定镜像自动计算、Agent/契约套件版本与验收清单路径下拉复用或自定义）、「设为候选/稳定镜像」两步浮窗（目标与灰度权重下拉）；
- **镜像发布**：独立入口（侧栏 System）；发布概览只读展示稳定镜像、候选镜像、灰度权重（0–100%）与版本数；点击「编辑发布配置」打开三步浮窗（选择稳定/候选镜像 → 灰度权重与命中预览 → 确认保存），镜像可从验收通过的发布记录与当前镜像下拉复用或自定义，权重提供快捷档位并自动计算命中候选成员；页面按成员分桶只读展示「当前镜像 / 生效镜像」与命中候选镜像的成员；Git 风格版本树展示每次保存/灰度/全量发布/回滚生成的版本（版本号、短 SHA、父版本、动作、时间与镜像）；支持「回滚灰度」（清空候选镜像与权重）、「全量发布候选镜像」（候选提升为稳定并清空候选与权重）与刷新；保存后调用 `/api/agents/rollout` 并提示更新的成员规格数量
- **模型网关**：Provider（含服务商预设与模型能力 `models[]`）、只读的固定模型 `AGI` 生效能力（由启用路由的 Provider 模型推导）、带 effort 的 Target 权重与价格（含缓存创建/读取价格，Target 从 Provider 已配置模型中选择）；分步浮窗流程与权重分流占比预览
- **用量统计**：按时间段、用户与 Target 模型查看请求数、成功率、总 Token（含缓存创建/读取）、缓存 Token（创建/读取）、成本、耗时、调用趋势（Token 分项堆叠，指标卡 / Token 列头 / 趋势柱子带 tooltip）与最近请求明细（含缓存 token），支持整体 / 按用户 / 按模型（Target 模型：Provider + 模型 + effort）/ 用户 × 模型 / 上游模型（合并 effort）维度，模型 Top 5 对 Target 模型排行并按 `targetId` 筛选
- **上下文工程**：展示定时/手动扫描汇总（Agent 在线/离线/错误/保留旧数据、Skill 激活率、Skill 调用、MCP 调用、上下文压缩、子代理调用、缓存命中率与峰值上下文占用）、各 Agent 统计、Skill 激活与调用排行（支持筛选与搜索）、MCP 服务/工具排行、工具调用分布与扫描历史；可切换定时扫描启停与间隔、立即扫描并导出报告压缩包

绑定会话通过通讯录的绑定入口与扫码浮窗操作，HTTP API 契约由外部 Hub 提供；Agent 镜像发布与灰度见面板「镜像发布」。

## 模型网关页

管理员在面板「模型网关」tab 在 Provider 中配置模型能力、添加带 effort 的 Target，无需手写数据库；Provider 与 Target 通过分步浮窗完成，表单在每一步做校验，确认页汇总后提交，删除操作需二次确认：

1. **固定模型 `AGI` 与生效能力（只读）**：页面顶部 Hero 显示固定模型名 `AGI`（「固定模型 AGI 与权重路由」）；「MODEL · 固定模型与生效能力（只读）」卡片只读展示 `GET /api/llm/model` 推导出的生效能力（输入模态、上下文窗口、最大输出），并说明由启用且 Provider 启用的 Target 候选模型推导：输入模态取共同支持项，`contextWindow` 与 `maxTokens` 取最小值，无可用 Target 时使用默认值；模型能力在 Provider 中配置，模型名固定为 `AGI`，不可新建、改名或删除，没有别名与默认 alias 流程，也没有「保存模型能力」表单。
2. **Provider**：新建为 5 步浮窗（选择服务商预设 → 基础信息 → 接入凭证 → 模型能力 → 确认保存），可选 11 个 OpenAI 兼容服务商预设（OpenAI、DeepSeek、Google Gemini、OpenRouter、Groq、xAI、Mistral、Moonshot AI（Kimi）、Together AI、Cerebras、NVIDIA NIM）或「自定义」；选中预设会预填名称、显示名与 `baseUrl`。编辑为 4 步（基础信息 → 接入凭证 → 模型能力 → 确认保存），API Key 留空保持、可显式清空或替换；「模型能力」步骤维护该 Provider 的 `models[]`：每个模型条目的模型名、输入模态（`text` 必选、`image` 可选）、上下文窗口 `contextWindow`、最大输出 `maxTokens`，可添加/移除条目，确认页逐条汇总；列表展示每个 Provider 的模型及能力摘要，未配置时显示「未配置模型能力」。列表只显示 `hasApiKey`，不回显明文；被 target 引用的 Provider 删除返回 409。
3. **Target 权重路由与分时计费**：4 步浮窗（上游模型 → 分流权重 → 价格与计量 → 确认添加/确认修改）；选择 Provider 后从该 Provider 已配置的 `models[]` 模型下拉选择 `upstreamModel`（展示所选模型的能力；Provider 无模型时提示先在 Provider 中添加模型），再选 `effort`（`off` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max`，默认 `medium`）、权重（0–1000000 整数）、启用。价格与计量步骤提供「计费预设」下拉（按 `upstreamModel` 提示并套用匹配的 DeepSeek 预设，或手动填写），可设置低峰/高峰各 4 项每百万 token 价格（缓存价格留空按输入价格计费，高峰未配置维度沿用低峰价格）、`currency`、`priceVersion`，并可开启「高峰/低峰分时计费」配置时区偏移、星期、时间段与节假日；关闭时全时段按低峰价格计费。Target 列表展示各 Target 的低峰/高峰价格与高峰时段规则摘要。分流权重步骤实时预览保存后该 Target 的归一化分流占比；页面顶部「配置流程」清单显示配置 Provider 与模型能力、添加 Target（Provider + 模型 + effort）、调整权重灰度的完成进度。
4. 页面文案：Agent 只认固定模型名 `AGI`，流量按 Target 权重在路由时间窗口内随机加权混合（窗口内粘性、跨窗口重抽，与 agentId 无关）；模型能力在 Provider 中配置并推导为 `AGI` 的生效能力；Target 支持低峰/高峰分时计费与 DeepSeek 计费预设；Provider API Key 加密保存、不回显。确认修改 Target 后，Hub 会按该 Target 当前定价与该行记录的 `pricePeriod` 重算该 Target 历史用量的成本与受影响分钟 rollup（`pricePeriod` 保留）。

## 用量统计页

左侧 `Gateway` 分组下的独立页面：可选择时间段（今日 / 近 24 小时 / 近 7 天 / 近 30 天 / 全部时间 / 自定义起止时间）与用户、模型（Target 模型，按 `targetId` 筛选）、状态、计费时段（全部时段 / 高峰时段 / 低峰时段，对应 `pricePeriod=peak|off_peak`）筛选，查看整体（Overall）请求数、成功率、总 Token（含缓存创建/缓存读取）、缓存 Token（创建/读取）、成本、平均耗时与平均 TTFT；各指标卡与 Token 列头带口径说明 tooltip。按小时/天查看调用趋势，Token 模式将输入拆分为未缓存输入 / 缓存创建 / 缓存读取再与输出堆叠，悬停或聚焦柱子显示该时间桶的请求、Token 分项、缓存占输入与成本明细提示。可在「整体总览 / 按用户 / 按模型（Target 模型：Provider + 模型 + effort）/ 用户 × 模型 / 上游模型（Provider + 上游模型，合并 effort）/ 按时段」维度间切换（Token 单元格含缓存创建/读取）；整体总览「模型 Top 5」对已路由的 Target 模型按请求数排行（未路由不进入 Top 5），点击 Top 5 行按该 `targetId` 筛选并切到「按模型」；底部列出最近请求明细（模型列显示 Target 模型，路由列显示 Provider 与 effort，含缓存 token 与计费时段标签：高峰时段 / 低峰时段）。成本按币种展示，缺失值不按 0 计价；用户标签结合通讯录显示脱敏姓名。修改 Target 定价并保存后历史用量成本会重算，页面重新查询即可看到最新总成本。接口契约见 [`llm-gateway.md`](llm-gateway.md) 第 4 节，统计接口的 `totals`、`series` 与各维度均返回缓存 token `SUM`，并含 `byPricePeriod` 与 `facets.pricePeriods`。

## 上下文工程统计

- **扫描范围**：Hub 启动后按配置启用定时扫描（默认每 360 分钟；首次启动或距上次扫描已超过间隔时在启动后约 5 秒触发），扫描所有已写入成员规格或此前扫描过的成员 Agent（含当前离线但保留历史数据的 Agent，跳过的未运行成员计入 `agents_skipped`）；页面「立即扫描」与 `POST /api/context-stats/scan` 可随时手动触发，与定时扫描互斥执行。
- **Agent 侧采集**：成员容器 `agent/start.mjs` 新增 `GET /context-stats`，由 `agent/context-stats.mjs` 流式读取 `/data/agent/sessions/**/session.*.jsonl.zstd`，输出会话、轮次、步骤、工具调用、Skill 目录暴露、Skill 模型加载/用户显式调用/失败次数、MCP 服务与工具调用、上下文压缩（`compaction/*` 事件）、子代理调用、Token 用量/缓存读取/峰值上下文占用，以及会话级原始调用元数据（工具名、Skill/MCP 归属、结果成败、时间与序号）；不读取或输出消息文本、工具参数/结果、技能正文与 MCP 配置。容器规格新增 `CONTEXT_STATS_VERSION=1`，部署新版本后 watcher 会因规格变化重建既有成员容器以启用该接口。
- **口径**：Skill 激活 = 模型通过 `skill` 工具加载该技能或用户以 `/<名称>` 显式调用；暴露 = 技能出现在会话的可用技能目录中。单个 Skill 的激活率 = 激活该技能的 Agent 数 ÷（暴露过或激活过该技能的 Agent 数）；整体激活率 = 激活的 Agent-Skill 项数 ÷ 暴露或激活过的 Agent-Skill 项数。缓存命中率 = 缓存读取 Token ÷（输入 Token + 缓存读取 Token）。峰值上下文占用 = 单步最大 `totalTokens` ÷ `contextWindow`。
- **历史开发向技能过滤**：已从成员 Agent 下线的内置技能 `verify`、`no-comment-lint`、`state-machine-evidence` 不在当前市场也不被任何成员安装时，聚合统计忽略旧会话中的同名暴露、激活、配置与调用记录，不再出现在「技能使用统计」与 Agent 指标中；当前市场重新提供或成员重新安装同名技能时仍正常统计。
- **持久化与保留**：`context_scan_config` 保存启停与间隔；`context_scan_runs` 保存每次扫描的触发方式、状态、计数、错误与摘要；`context_agent_stats` 保存每个成员最近一次成功扫描的原始返回 JSON 与最近探测状态/错误，后续离线或失败不会覆盖上次成功数据并会标记为 stale。
- **报告导出**：`GET /api/context-stats/export` 返回 ZIP（`context-engineering-report-<UTC 时间>.zip`），包含 `README.md`、`report.md`、`data/overview.json`、`raw/agents/<agentId>.json`、`raw/runs.json`、`config/skills.json`（不含技能正文）、`config/mcp.json`（不含 URL 与 Headers）与 `manifest.json`（各文件 SHA-256）；不包含对话文本、工具参数/结果或任何凭据。
- **市场反映**：Skill 市场卡片与详情页显示扫描得到的激活率、暴露/激活 Agent 数、模型加载/用户调用次数与最近使用时间；个人 MCP 卡片显示该成员各 MCP 服务的累计调用次数与工具数。API：`GET /api/context-stats`、`PUT /api/context-stats/config`、`POST /api/context-stats/scan`、`GET /api/context-stats/export`，字段契约由外部 Hub 的上下文工程扫描与报告导出接口提供。

