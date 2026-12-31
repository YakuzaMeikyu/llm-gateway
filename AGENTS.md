# AGENTS.md

## 仓库范围

- `gateway/`：Rust LLM 流量网关（鉴权、固定模型 `AGI`、按时间窗口粘性的随机加权路由、SSE 透传、usage 旁路）。
- `usage-worker/`：Node 26 + TypeScript 的 Redis Stream 用量计算后端（归一、成本计算、幂等入账）。
- `web/`：React 管理控制台，构建产物由外部 Hub 静态托管。
- `contracts/`：usage 事件与用量统计类型、`peakSchedule` 校验边界、成本公式与分时判定、路由/灰度分桶与工具链版本的单一来源。
- Hub（`server/`）、成员 Agent（`agent/`）与 `git-sync/` 不在本仓库；本仓库组件通过 HTTP、Redis Stream 与外部 Hub 交互，接口契约见 `docs/llm-gateway.md`。

## 分支与版本

- `main` 保存当前基线；不同功能版本在独立分支开发，通过 PR 合入 `main`。
- 所有分支与 PR 都触发 GitHub Actions CI（`ubuntu-latest` 托管 runner），使用仓库内 PFK 验证。

## 契约与生成物

- 修改 `contracts/` 后运行 `npm run contracts:generate` 重新生成各组件文件；不要手改 `*.generated.*` 或 `*_generated.rs`。
- `npm run contracts:check` 校验生成物一致性与共享向量；修改接口时先改 `docs/llm-gateway.md` 与 `contracts/`，再同步组件与测试。
- `gateway/`、`usage-worker/`、`web/` 不得引用仓库外目录；`web/test/hub-routes.json` 是外部 Hub 路由快照，Hub 路由变化时同步更新。

## 开发框架与技能

- 本项目的验证、lint 与状态机证据由 project-framework-kit（命令 `pfk`，仓库 `devDependencies` 固定 `@yakuzaryo/project-framework-kit@0.3.0`）提供；先在仓库根目录运行 `npm ci` 安装依赖。内置 skills 在 `.agents/skills/`（`verify`、`no-comment-lint`、`state-machine-evidence`、`ui-evidence`），DSH 等 Agent 会自动发现。
- **完成前必须验证**：先写可判定的 finish condition，再运行 `npm run verify -- doctor` 与 `npm run verify -- run --feature stack`（等价于 `pfk verify ...`），拿到 `.task/evidence/<run-id>/manifest.json` 的 `verdict=pass`，且 `git_sha` 是当前提交、工作区干净；没有 pass manifest 不得报完成。回复附 `.task/verify/latest.json` 指向的 manifest、命令与关键 check。验证项只按 `verify.config.json` 里已写明的 feature 与 checks 执行，不自动新增，也不放宽 finish condition 来迎合证据。详见 `.agents/skills/verify/SKILL.md`。
- 安装子组件依赖：`npm run install:all`（在 `web/` 与 `usage-worker/` 执行 `npm ci`）；`gateway/` 由 Cargo 管理（Rust 1.85）。
- **禁止注释**：代码、配置、脚本中不得有注释（shebang 除外）。提交前运行 `npm run lint`（`pfk lint`）；verify doctor 遇到注释会以 exit 2 / inconclusive 停下。详见 `.agents/skills/no-comment-lint/SKILL.md`。
- **状态机证据给人类看**：每次功能更新或修复（GUI 样式与动画效果更新除外）后，由 subagent 直接读取最终源码、测试与 diff 绘制状态机，运行 `pfk state-machine render <acceptance.yaml>`；仓库只提交 `acceptance.yaml`、`evidence.json` 与简短 `README.md`（记录提交 SHA、图 SHA-256 与 PR 附件链接），PNG/SVG/HTML 不提交进 git（已由 `.gitignore` 忽略），改为把 PNG/SVG 作为 PR 描述/评论附件（`gh pr create/comment --attach` 或网页粘贴）连同哈希提交给人类在 PR、Issue 或回复中审阅；不要让 subagent 审核已生成的状态机，也不以 subagent 结论代替人类审核。GUI 样式与动画效果更新不需要状态机证据。详见 `.agents/skills/state-machine-evidence/SKILL.md`。
- **UI 改动证据**：涉及 UI 的改动先加载 `.agents/skills/ui-evidence/SKILL.md`；采集真实窗口 Before/After 截图与动效 GIF 优先使用 `pfk evidence`（先运行 `pfk evidence doctor` 检查 Xvfb、Chrome/Chromium 与 xdotool；`pfk evidence template readme|steps|seed` 提供模板），采集结束用 `pfk evidence stop <session.json>` 回收本会话的 Chrome 与 Xvfb；PR 必须附真实应用的 Before 与 After 截图（同一场景、视口、主题，标明基线提交与改动提交）。仅当改动涉及动效或动画反馈（动画、过渡、加载态动画、悬停/点击/聚焦等交互反馈动效、滚动驱动效果等）时，还须附 Before 与 After GIF，并列出 Before/After 动画性能指标（如帧率、帧耗时、动画耗时/完成时间）；纯静态 UI 改动不需要 GIF，也没有动画性能指标。截图与 GIF 不提交进 git（`docs/evidence` 下图片/GIF 已忽略），通过 PR 附件上传，`docs/evidence/<evidence-id>/README.md` 记录元数据、SHA-256 与附件链接。GIF 必须由真实窗口在本地采集、本地拼装，不得把逐帧截图送入模型上下文；不使用 Playwright/Puppeteer/CDP 或 headless 替代；采集结束立即回收本次启动的 Chrome/Xvfb。
- **PR 内容**：按 `.github/PULL_REQUEST_TEMPLATE.md`（由 `pfk init` 生成）写 PR；保留原有改动内容（改了什么、影响范围与关键实现），改动效果不需要文字描述，直接给出 Before/After 对比图片并在动画/动效更新时列出性能指标；保留验证、证据（图片贴 PR 附件、不提交进 git）与剩余限制。
- 不把真实 Provider API Key、Agent token、内部 token、私钥或密码写进仓库、日志、证据、manifest 或 PR 描述；测试只用明显的假值。
