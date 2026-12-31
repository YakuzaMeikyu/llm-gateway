import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BrainCircuit,
  Clock,
  Database,
  Download,
  Gauge,
  Layers,
  Play,
  Radar,
  RefreshCw,
  Search,
  Server,
  Sparkles,
} from "lucide-react";
import {
  api,
  type ContextMcpMemberStat,
  type ContextMcpServerStat,
  type ContextScanRun,
  type ContextSkillStat,
  type ContextStats,
  type ContextStatsAgent,
  type ContextStatsSummary,
} from "../api";
import MarketHero from "../components/MarketHero";
import {
  agentStatusLabel,
  agentStatusTone,
  filterSkillStats,
  formatCount,
  formatDateTime,
  formatDurationSeconds,
  formatPercent,
  percentWidth,
  scanStatusLabel,
  scanStatusTone,
  sortMcpServerStats,
  sortSkillStats,
  topTools,
  type SkillStatFilter,
} from "../context-stats";

interface Props {
  toast: (msg: string, err?: boolean) => void;
}

type Tone = "ok" | "warn" | "err" | "idle";

type KpiTone = "blue" | "gold" | "green" | "warn" | "red";

const TONE_BADGE: Record<Tone, string> = {
  ok: "sent",
  warn: "queued",
  err: "failed",
  idle: "unbound",
};

const SKILL_FILTERS: Array<{ value: SkillStatFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "market", label: "市场内" },
  { value: "activated", label: "已激活" },
  { value: "inactive", label: "未激活" },
  { value: "non_market", label: "非市场" },
];

function agentInitial(agent: ContextStatsAgent): string {
  const name = (agent.real_name_masked || agent.user_unique_id || "?").replace(/[*·\s]/g, "");
  return (name || "?").slice(0, 1).toUpperCase();
}

function Kpi({
  icon: Icon,
  tone,
  label,
  value,
  sub,
}: {
  icon: LucideIcon;
  tone: KpiTone;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="ctx-kpi">
      <span className={`ctx-kpi-icon ${tone}`} aria-hidden="true"><Icon size={16} /></span>
      <span className="ctx-kpi-body">
        <span className="ctx-kpi-label">{label}</span>
        <span className="ctx-kpi-value">{value}</span>
        <span className="ctx-kpi-sub">{sub}</span>
      </span>
    </div>
  );
}

function AgentCard({ agent }: { agent: ContextStatsAgent }) {
  const metrics = agent.metrics;
  const tone = agentStatusTone(agent.status);
  return (
    <article className={`ctx-agent tone-${tone}`}>
      <div className="ctx-agent-head">
        <div className="ctx-agent-id">
          <span className="ctx-agent-mark" aria-hidden="true">{agentInitial(agent)}</span>
          <div className="ctx-agent-copy">
            <div className="ctx-agent-name">{agent.real_name_masked || "未命名成员"}</div>
            <div className="ctx-agent-uid mono" title={`${agent.user_unique_id}${agent.agent_id ? ` · ${agent.agent_id}` : ""}`}>
              {agent.user_unique_id}{agent.agent_id ? ` · ${agent.agent_id}` : ""}
            </div>
          </div>
        </div>
        <div className="ctx-agent-badges">
          <span className={`badge ${TONE_BADGE[tone]}`}>{agentStatusLabel(agent.status)}</span>
          {agent.stale && <span className="badge queued">数据过期</span>}
          {!agent.enabled && <span className="badge unbound">已停用</span>}
          {!agent.reachable && <span className="badge unbound">不可达</span>}
        </div>
      </div>
      <div className="ctx-agent-metrics">
        <div className="ctx-metric">
          <span className="ctx-metric-label">激活率</span>
          <span className="ctx-metric-value">{formatPercent(metrics.activation_rate)}</span>
          <span className="ctx-metric-sub">
            配置 {formatCount(metrics.configured_skills.length)} · 暴露 {formatCount(metrics.skills_exposed.length)} · 激活 {formatCount(metrics.skills_activated.length)}
          </span>
        </div>
        <div className="ctx-metric">
          <span className="ctx-metric-label">技能调用</span>
          <span className="ctx-metric-value">{formatCount(metrics.skill_tool_calls + metrics.skill_user_invocations)}</span>
          <span className="ctx-metric-sub">工具 {formatCount(metrics.skill_tool_calls)} · 显式 {formatCount(metrics.skill_user_invocations)}</span>
        </div>
        <div className="ctx-metric">
          <span className="ctx-metric-label">MCP 调用</span>
          <span className="ctx-metric-value">{formatCount(metrics.mcp_calls)}</span>
          <span className="ctx-metric-sub">使用 {formatCount(metrics.mcp_servers.length)} 个服务 · 配置 {formatCount(metrics.configured_mcp_servers.length)}</span>
        </div>
        <div className="ctx-metric">
          <span className="ctx-metric-label">上下文压缩</span>
          <span className="ctx-metric-value">{formatCount(metrics.compactions)}</span>
          <span className="ctx-metric-sub">子代理 {formatCount(metrics.subagent_calls)} 次</span>
        </div>
        <div className="ctx-metric">
          <span className="ctx-metric-label">缓存命中</span>
          <span className="ctx-metric-value">{formatPercent(metrics.cache_hit_rate)}</span>
          <span className="ctx-metric-sub">读 {formatCount(metrics.cache_read_tokens)} · 写 {formatCount(metrics.cache_creation_tokens)}</span>
        </div>
        <div className="ctx-metric">
          <span className="ctx-metric-label">峰值上下文</span>
          <span className="ctx-metric-value">{formatPercent(metrics.peak_context_ratio)}</span>
          <span className="ctx-metric-sub">
            {formatCount(metrics.peak_context_tokens)} / {metrics.context_window === null ? "—" : formatCount(metrics.context_window)} tokens
          </span>
        </div>
        <div className="ctx-metric">
          <span className="ctx-metric-label">会话 / 轮次 / 步骤</span>
          <span className="ctx-metric-value">
            {formatCount(metrics.sessions)} / {formatCount(metrics.turns)} / {formatCount(metrics.steps)}
          </span>
          <span className="ctx-metric-sub">工具调用 {formatCount(metrics.tool_calls)} 次</span>
        </div>
        <div className="ctx-metric">
          <span className="ctx-metric-label">Tokens</span>
          <span className="ctx-metric-value">{formatCount(metrics.input_tokens + metrics.output_tokens)}</span>
          <span className="ctx-metric-sub">输入 {formatCount(metrics.input_tokens)} · 输出 {formatCount(metrics.output_tokens)}</span>
        </div>
      </div>
      <div className="ctx-agent-foot">
        <span>最近扫描 {formatDateTime(agent.scanned_at)}</span>
        <span>最近探测 {formatDateTime(agent.probed_at)}</span>
        {metrics.skill_failed_calls > 0 && <span>技能失败 {formatCount(metrics.skill_failed_calls)} 次</span>}
      </div>
      {agent.error && (
        <div className="ctx-agent-error" title={agent.error}>
          <AlertTriangle size={13} aria-hidden="true" />
          <span>{agent.error}</span>
        </div>
      )}
    </article>
  );
}

function SkillRow({ stat }: { stat: ContextSkillStat }) {
  return (
    <div className="ctx-table-row ctx-skill-row">
      <span className="ctx-cell-main">
        <span className="ctx-cell-title">
          <span className="mono ctx-name" title={stat.name}>{stat.name}</span>
          <span className={`badge ${stat.in_market ? "type" : "unbound"}`}>{stat.in_market ? "市场内" : "非市场"}</span>
        </span>
      </span>
      <span className="ctx-cell-main">
        <span className="ctx-cell-title">{formatCount(stat.installed_agents)}</span>
        <span className="ctx-cell-sub">配置 {formatCount(stat.configured_agents)}</span>
      </span>
      <span>{formatCount(stat.exposed_agents)}</span>
      <span>{formatCount(stat.activated_agents)}</span>
      <span className="ctx-rate">
        <span className="ctx-bar" aria-hidden="true">
          <span className="ctx-bar-fill" style={{ width: `${percentWidth(stat.activation_rate)}%` }} />
        </span>
        <span className="ctx-rate-value">{formatPercent(stat.activation_rate)}</span>
      </span>
      <span className="ctx-cell-main">
        <span className="ctx-cell-title">{formatCount(stat.calls)}</span>
        <span className="ctx-cell-sub">工具 {formatCount(stat.tool_calls)} · 显式 {formatCount(stat.user_invocations)}</span>
      </span>
      <span className="ctx-cell-sub">{formatDateTime(stat.last_used_at)}</span>
    </div>
  );
}

function McpServerRow({ server }: { server: ContextMcpServerStat }) {
  const tools = topTools(server.tools, 3);
  return (
    <div className="ctx-table-row ctx-mcp-row">
      <span className="ctx-cell-main">
        <span className="ctx-cell-title"><span className="mono ctx-name" title={server.server_name}>{server.server_name}</span></span>
        {server.configured_names.length > 0 && (
          <span className="ctx-cell-sub" title={server.configured_names.join("、")}>
            {server.configured_names.join("、")}
          </span>
        )}
      </span>
      <span className="ctx-cell-main">
        <span className="ctx-cell-title">{formatCount(server.configured_agents)} / {formatCount(server.used_agents)}</span>
        <span className="ctx-cell-sub">配置 / 使用 Agent</span>
      </span>
      <span>{formatCount(server.calls)}</span>
      <span>{formatCount(server.distinct_tools)}</span>
      <span
        className="ctx-tools-inline"
        title={server.tools.map((tool) => `${tool.name} · ${formatCount(tool.calls)} 次`).join("\n")}
      >
        {tools.length > 0 ? tools.map((tool) => `${tool.name} ${formatCount(tool.calls)}`).join(" · ") : "—"}
      </span>
      <span className="ctx-cell-sub">{formatDateTime(server.last_used_at)}</span>
    </div>
  );
}

function RunCard({ run }: { run: ContextScanRun }) {
  const tone = scanStatusTone(run.status);
  return (
    <article className="ctx-run">
      <div className="ctx-run-head">
        <span className="ctx-run-id">#{run.id}</span>
        <span className="badge unbound">{run.trigger === "manual" ? "手动" : "定时"}</span>
        <span className={`badge ${TONE_BADGE[tone]}`}>{scanStatusLabel(run.status)}</span>
        <span className="ctx-run-time">
          {formatDateTime(run.started_at)} · 耗时 {formatDurationSeconds(run.started_at, run.finished_at)}
        </span>
      </div>
      <div className="ctx-run-metrics">
        <span>Agent <strong>{formatCount(run.agents_ok)}</strong>/{formatCount(run.agents_total)} 正常</span>
        <span>离线 <strong>{formatCount(run.agents_offline)}</strong></span>
        <span>异常 <strong>{formatCount(run.agents_error)}</strong></span>
        <span>过期 <strong>{formatCount(run.agents_stale)}</strong></span>
        <span>激活率 <strong>{formatPercent(run.summary.activation_rate)}</strong></span>
        <span>技能调用 <strong>{formatCount(run.summary.skill_tool_calls + run.summary.skill_user_invocations)}</strong></span>
        <span>MCP 调用 <strong>{formatCount(run.summary.mcp_calls)}</strong></span>
      </div>
      {run.error && (
        <div className="ctx-run-error">
          <AlertTriangle size={13} aria-hidden="true" />
          <span>{run.error}</span>
        </div>
      )}
    </article>
  );
}

export default function ContextStatsView({ toast }: Props) {
  const [data, setData] = useState<ContextStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [intervalDraft, setIntervalDraft] = useState("60");
  const [configDirty, setConfigDirty] = useState(false);
  const dirtyRef = useRef(false);
  const [skillFilter, setSkillFilter] = useState<SkillStatFilter>("all");
  const [skillSearch, setSkillSearch] = useState("");
  const [memberMcpOpen, setMemberMcpOpen] = useState(false);

  const load = useCallback(async (mode: "initial" | "manual" | "silent") => {
    if (mode === "initial") setLoading(true);
    else if (mode === "manual") setRefreshing(true);
    try {
      const next = await api.contextStats();
      setData(next);
      setError(null);
      if (!dirtyRef.current) {
        setEnabled(next.config.enabled);
        setIntervalDraft(String(next.config.interval_minutes));
      }
    } catch (e) {
      const message = (e as Error).message;
      setError(message);
      if (mode === "manual") toast(message, true);
    } finally {
      if (mode === "initial") setLoading(false);
      else if (mode === "manual") setRefreshing(false);
    }
  }, [toast]);

  useEffect(() => {
    void load("initial");
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void load("silent");
    }, 30000);
    return () => window.clearInterval(timer);
  }, [load]);

  function markDirty(): void {
    dirtyRef.current = true;
    setConfigDirty(true);
  }

  async function runScan(): Promise<void> {
    if (scanning) return;
    setScanning(true);
    try {
      const res = await api.scanContextStats();
      setData(res.stats);
      setError(null);
      if (!dirtyRef.current) {
        setEnabled(res.stats.config.enabled);
        setIntervalDraft(String(res.stats.config.interval_minutes));
      }
      const failed = res.run.status !== "ok";
      toast(
        `扫描${res.run.status === "failed" ? "失败" : "完成"}：正常 ${res.run.agents_ok}/${res.run.agents_total} 个 Agent${res.run.error ? `，${res.run.error}` : ""}`,
        failed,
      );
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setScanning(false);
    }
  }

  async function saveConfig(): Promise<void> {
    const interval = Number(intervalDraft);
    if (!Number.isInteger(interval) || interval < 1 || interval > 10080) {
      toast("扫描间隔需为 1 到 10080 之间的整数分钟", true);
      return;
    }
    setSavingConfig(true);
    try {
      const res = await api.updateContextStatsConfig({ enabled, interval_minutes: interval });
      dirtyRef.current = false;
      setConfigDirty(false);
      setEnabled(res.config.enabled);
      setIntervalDraft(String(res.config.interval_minutes));
      setData((prev) => (prev ? { ...prev, config: res.config } : prev));
      toast("扫描配置已保存");
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSavingConfig(false);
    }
  }

  const agentList = data?.agents ?? [];
  const skillList = data?.skills ?? [];
  const runList = data?.runs ?? [];
  const skills = useMemo(
    () => sortSkillStats(filterSkillStats(skillList, skillFilter, skillSearch)),
    [skillList, skillFilter, skillSearch],
  );
  const mcpServers = useMemo(() => sortMcpServerStats(data?.mcp_servers ?? []), [data]);
  const tools = useMemo(() => topTools(data?.tools ?? [], 10), [data]);
  const memberMcp = useMemo(() => {
    return [...(data?.mcp ?? [])].sort(
      (a, b) =>
        b.calls - a.calls ||
        a.user_unique_id.localeCompare(b.user_unique_id, "zh-Hans-CN") ||
        a.server_name.localeCompare(b.server_name, "zh-Hans-CN"),
    );
  }, [data]);
  const maxToolCalls = tools.length > 0 ? tools[0].calls : 0;
  const summary: ContextStatsSummary | null = data ? data.summary : null;
  const scanTone = scanStatusTone(data?.config.last_scan_status);

  return (
    <div className="fade-in ctx-page">
      <MarketHero
        eyebrow="INSIGHTS · CONTEXT ENGINEERING"
        title="上下文工程"
        subtitle="汇总各成员 Agent 的上下文工程扫描结果：技能暴露与激活、MCP 调用、上下文压缩、缓存命中与上下文峰值，用于评估上下文管理质量与用量。"
        badge={data ? scanStatusLabel(data.config.last_scan_status) : undefined}
        stats={data ? [
          { value: `${formatCount(data.summary.agents_scanned)}/${formatCount(data.summary.agents_total)}`, label: " 个 Agent 已扫描" },
          { value: formatPercent(data.summary.activation_rate), label: " 技能激活率" },
          { value: formatCount(data.summary.skill_pairs_exposed), label: " 个技能暴露对" },
          { value: formatCount(data.summary.mcp_calls), label: " 次 MCP 调用" },
          { value: formatCount(data.summary.sessions), label: " 个会话" },
        ] : undefined}
        actions={(
          <>
            <button
              type="button"
              className="btn sm hero-refresh"
              onClick={() => { void load("manual"); }}
              disabled={refreshing || scanning}
            >
              <RefreshCw size={14} aria-hidden="true" />{refreshing ? "刷新中…" : "刷新"}
            </button>
            <button
              type="button"
              className="btn sm accent"
              onClick={() => { void runScan(); }}
              disabled={scanning}
            >
              <Play size={14} aria-hidden="true" />{scanning ? "扫描中…" : "立即扫描"}
            </button>
            <a className="btn sm hero-refresh" href="/api/context-stats/export" download>
              <Download size={14} aria-hidden="true" />导出报告
            </a>
          </>
        )}
      />

      {error && (
        <div className="card card-pad ctx-error" role="alert">
          <span><AlertTriangle size={14} aria-hidden="true" />上下文统计加载失败：{error}</span>
          <button type="button" className="btn sm" onClick={() => { void load("manual"); }} disabled={refreshing}>重试</button>
        </div>
      )}

      {!data ? (
        <div className="card">
          <div className="empty">
            <div className="glyph">◇</div>
            {loading ? "加载上下文工程统计…" : "暂无上下文工程统计数据"}
          </div>
        </div>
      ) : (
        <>
          <section className="card card-pad ctx-status-bar">
            <span className="ctx-status-main">
              <Clock size={14} aria-hidden="true" />
              <span>上次扫描 {formatDateTime(data.config.last_scan_at)}</span>
              <span className={`badge ${TONE_BADGE[scanTone]}`}>{scanStatusLabel(data.config.last_scan_status)}</span>
            </span>
            <span className="hint">最近完成 {formatDateTime(data.config.last_finished_at)}</span>
            <span className="hint">下次扫描 {data.config.enabled ? formatDateTime(data.config.next_scan_at) : "已关闭"}</span>
            <span className="hint">数据生成于 {formatDateTime(data.generated_at)}</span>
            {data.config.last_scan_error && (
              <span className="ctx-status-error">
                <AlertTriangle size={13} aria-hidden="true" />
                <span>{data.config.last_scan_error}</span>
              </span>
            )}
          </section>

          <section className="card ctx-panel" aria-label="扫描计划">
            <div className="ctx-section-head">
              <div>
                <div className="ctx-section-title"><Gauge size={15} aria-hidden="true" />扫描计划</div>
                <div className="hint">按固定间隔扫描各成员 Agent 的上下文工程指标；关闭后仅保留手动扫描。</div>
              </div>
              {configDirty && <span className="badge queued">有待保存修改</span>}
            </div>
            <div className="ctx-config-grid">
              <div className="ctx-config-controls">
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => { setEnabled(e.target.checked); markDirty(); }}
                  />
                  <span className="switch-track"><span className="switch-thumb" /></span>
                  <span className="switch-label">启用定时扫描</span>
                </label>
                <label className="ctx-config-field">
                  <span className="ctx-config-label">扫描间隔（分钟）</span>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={10080}
                    step={1}
                    value={intervalDraft}
                    onChange={(e) => { setIntervalDraft(e.target.value); markDirty(); }}
                    aria-label="扫描间隔（分钟）"
                  />
                </label>
                <button
                  type="button"
                  className="btn sm primary"
                  onClick={() => { void saveConfig(); }}
                  disabled={savingConfig}
                >
                  {savingConfig ? "保存中…" : "保存配置"}
                </button>
              </div>
              <div className="ctx-config-meta">
                <div className="ctx-config-row">
                  <span>扫描状态</span>
                  <span className={`badge ${TONE_BADGE[scanStatusTone(data.config.last_scan_status)]}`}>
                    {scanStatusLabel(data.config.last_scan_status)}
                  </span>
                </div>
                <div className="ctx-config-row">
                  <span>定时扫描</span>
                  <span>{data.config.enabled ? "已启用" : "已关闭"}</span>
                </div>
                <div className="ctx-config-row">
                  <span>下次扫描</span>
                  <span>{data.config.enabled ? formatDateTime(data.config.next_scan_at) : "已关闭"}</span>
                </div>
                <div className="ctx-config-row">
                  <span>上次扫描</span>
                  <span>{formatDateTime(data.config.last_scan_at)}</span>
                </div>
                <div className="ctx-config-row">
                  <span>最近完成</span>
                  <span>{formatDateTime(data.config.last_finished_at)}</span>
                </div>
              </div>
            </div>
            <div className="hint">间隔范围 1 到 10080 分钟；配置变更会立即生效。</div>
          </section>

          {summary && (
            <div className="ctx-kpis">
              <Kpi
                icon={Radar}
                tone="blue"
                label="Agent 扫描"
                value={`${formatCount(summary.agents_scanned)} / ${formatCount(summary.agents_total)}`}
                sub={`正常 ${formatCount(summary.agents_ok)} · 离线 ${formatCount(summary.agents_offline)} · 异常 ${formatCount(summary.agents_error)} · 过期 ${formatCount(summary.agents_stale)}`}
              />
              <Kpi
                icon={Sparkles}
                tone="gold"
                label="技能激活率"
                value={formatPercent(summary.activation_rate)}
                sub={`激活 ${formatCount(summary.skill_pairs_activated)} / 暴露 ${formatCount(summary.skill_pairs_exposed)} 个技能-成员对`}
              />
              <Kpi
                icon={Activity}
                tone="blue"
                label="技能调用"
                value={formatCount(summary.skill_tool_calls + summary.skill_user_invocations)}
                sub={`工具 ${formatCount(summary.skill_tool_calls)} · 显式 ${formatCount(summary.skill_user_invocations)} · 失败 ${formatCount(summary.skill_failed_calls)}`}
              />
              <Kpi
                icon={Server}
                tone="blue"
                label="MCP 调用"
                value={formatCount(summary.mcp_calls)}
                sub={`使用 ${formatCount(summary.mcp_servers_used)} 个服务`}
              />
              <Kpi
                icon={Layers}
                tone="gold"
                label="上下文压缩"
                value={formatCount(summary.compactions)}
                sub={`子代理调用 ${formatCount(summary.subagent_calls)} 次`}
              />
              <Kpi
                icon={Database}
                tone="green"
                label="缓存命中率"
                value={formatPercent(summary.cache_hit_rate)}
                sub={`缓存读 ${formatCount(summary.cache_read_tokens)} · 写 ${formatCount(summary.cache_creation_tokens)} tokens`}
              />
              <Kpi
                icon={Gauge}
                tone="gold"
                label="峰值上下文占比"
                value={formatPercent(summary.peak_context_ratio)}
                sub={`峰值 ${formatCount(summary.peak_context_tokens)} / 窗口 ${summary.context_window === null ? "—" : formatCount(summary.context_window)} tokens`}
              />
              <Kpi
                icon={BarChart3}
                tone="blue"
                label="会话 / 工具调用"
                value={formatCount(summary.sessions)}
                sub={`轮次 ${formatCount(summary.turns)} · 步骤 ${formatCount(summary.steps)} · 工具 ${formatCount(summary.tool_calls)}`}
              />
            </div>
          )}

          <section className="card ctx-panel">
            <div className="ctx-section-head">
              <div>
                <div className="ctx-section-title"><BrainCircuit size={15} aria-hidden="true" />Agent 扫描明细</div>
                <div className="hint">共 {formatCount(agentList.length)} 个 Agent；指标来自各成员最近的上下文工程扫描。</div>
              </div>
            </div>
            {agentList.length === 0 ? (
              <div className="empty">
                <div className="glyph">◇</div>
                <div className="empty-title">尚无 Agent 扫描数据</div>
                <div className="empty-sub">点击右上角「立即扫描」采集各成员的上下文工程指标。</div>
              </div>
            ) : (
              <div className="ctx-agents">
                {agentList.map((agent) => <AgentCard key={agent.member_id} agent={agent} />)}
              </div>
            )}
          </section>

          <section className="card ctx-panel">
            <div className="ctx-section-head">
              <div>
                <div className="ctx-section-title"><Sparkles size={15} aria-hidden="true" />技能使用统计</div>
                <div className="hint">按技能聚合各 Agent 的暴露、激活与调用；调用量按工具调用与用户显式调用合计。</div>
              </div>
              <span className="hint">{formatCount(skills.length)} / {formatCount(skillList.length)}</span>
            </div>
            <div className="ctx-toolbar">
              <div className="market-search">
                <Search size={15} aria-hidden="true" />
                <input
                  className="input"
                  type="search"
                  placeholder="搜索技能名称"
                  aria-label="搜索技能统计"
                  value={skillSearch}
                  onChange={(e) => setSkillSearch(e.target.value)}
                />
              </div>
              <div className="chips" role="group" aria-label="技能统计筛选">
                {SKILL_FILTERS.map((item) => (
                  <button
                    type="button"
                    key={item.value}
                    className={`chip${skillFilter === item.value ? " active" : ""}`}
                    onClick={() => setSkillFilter(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            {skillList.length === 0 ? (
              <div className="empty">
                <div className="glyph">◇</div>
                <div className="empty-title">尚无技能暴露数据</div>
                <div className="empty-sub">扫描完成后将展示各技能的暴露、激活与调用统计。</div>
              </div>
            ) : skills.length === 0 ? (
              <div className="empty">
                <div className="empty-title">没有匹配的技能</div>
                <div className="empty-sub">试试更换关键词或筛选条件。</div>
              </div>
            ) : (
              <div className="ctx-table-scroll">
                <div className="ctx-table ctx-skill-table">
                  <div className="ctx-table-head ctx-skill-row">
                    <span>技能</span>
                    <span>已安装</span>
                    <span>暴露</span>
                    <span>激活</span>
                    <span>激活率</span>
                    <span>调用</span>
                    <span>最近使用</span>
                  </div>
                  {skills.map((stat) => <SkillRow key={stat.name} stat={stat} />)}
                </div>
              </div>
            )}
          </section>

          <section className="card ctx-panel">
            <div className="ctx-section-head">
              <div>
                <div className="ctx-section-title"><Server size={15} aria-hidden="true" />MCP 使用统计</div>
                <div className="hint">按 MCP 服务聚合成员的配置与调用；同一服务在不同成员下的配置名会归并统计。</div>
              </div>
            </div>
            {mcpServers.length === 0 ? (
              <div className="empty">
                <div className="glyph">◇</div>
                <div className="empty-title">尚无 MCP 调用数据</div>
                <div className="empty-sub">扫描完成后将展示 MCP 服务的使用情况。</div>
              </div>
            ) : (
              <>
                <div className="ctx-table-scroll">
                  <div className="ctx-table ctx-mcp-table">
                    <div className="ctx-table-head ctx-mcp-row">
                      <span>MCP 服务</span>
                      <span>配置 / 使用</span>
                      <span>调用</span>
                      <span>工具</span>
                      <span>常用工具</span>
                      <span>最近使用</span>
                    </div>
                    {mcpServers.map((server) => <McpServerRow key={server.server_name} server={server} />)}
                  </div>
                </div>
                {memberMcp.length > 0 && (
                  <div className="ctx-mcp-members-wrap">
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => setMemberMcpOpen((value) => !value)}
                      aria-expanded={memberMcpOpen}
                    >
                      {memberMcpOpen ? "收起成员明细" : `展开成员明细（${formatCount(memberMcp.length)}）`}
                    </button>
                    {memberMcpOpen && (
                      <div className="ctx-mcp-members">
                        {memberMcp.map((item: ContextMcpMemberStat) => (
                          <div className="ctx-mcp-member-row" key={`${item.member_id}-${item.server_name}-${item.configured_name ?? ""}`}>
                            <span className="ctx-mcp-member-name">
                              <strong>{item.user_unique_id}</strong> · {item.server_name}
                            </span>
                            {item.configured_name && <span className="badge unbound">{item.configured_name}</span>}
                            {!item.configured && <span className="badge queued">未配置</span>}
                            <span className="ctx-mcp-member-meta">
                              调用 {formatCount(item.calls)} 次 · {formatCount(item.distinct_tools)} 个工具 · 最近 {formatDateTime(item.last_used_at)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </section>

          {summary && (
            <section className="card ctx-panel">
              <div className="ctx-section-head">
                <div>
                  <div className="ctx-section-title"><Activity size={15} aria-hidden="true" />上下文工程明细</div>
                  <div className="hint">工具调用分布（前 10）与 token、缓存、上下文峰值指标。</div>
                </div>
              </div>
              <div className="ctx-detail-grid">
                <div>
                  <div className="ctx-subtitle">工具调用 Top 10</div>
                  {tools.length === 0 ? (
                    <div className="hint">尚无工具调用数据</div>
                  ) : (
                    <div className="ctx-tools">
                      {tools.map((tool) => (
                        <div className="ctx-tool-row" key={tool.name}>
                          <span className="ctx-tool-name" title={tool.name}>{tool.name}</span>
                          <span className="ctx-bar" aria-hidden="true">
                            <span
                              className="ctx-bar-fill blue"
                              style={{ width: `${maxToolCalls > 0 ? Math.round((tool.calls / maxToolCalls) * 100) : 0}%` }}
                            />
                          </span>
                          <span className="ctx-tool-calls">{formatCount(tool.calls)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="hint">包含所有工具调用，MCP 与技能工具同样计入。</div>
                </div>
                <div>
                  <div className="ctx-subtitle">Token 与上下文</div>
                  <div className="ctx-token-grid">
                    <div className="ctx-token">
                      <span className="ctx-token-k">输入 Tokens</span>
                      <span className="ctx-token-v">{formatCount(summary.input_tokens)}</span>
                    </div>
                    <div className="ctx-token">
                      <span className="ctx-token-k">输出 Tokens</span>
                      <span className="ctx-token-v">{formatCount(summary.output_tokens)}</span>
                    </div>
                    <div className="ctx-token">
                      <span className="ctx-token-k">缓存读取</span>
                      <span className="ctx-token-v">{formatCount(summary.cache_read_tokens)}</span>
                    </div>
                    <div className="ctx-token">
                      <span className="ctx-token-k">缓存写入</span>
                      <span className="ctx-token-v">{formatCount(summary.cache_creation_tokens)}</span>
                    </div>
                    <div className="ctx-token">
                      <span className="ctx-token-k">缓存命中率</span>
                      <span className="ctx-token-v">{formatPercent(summary.cache_hit_rate)}</span>
                    </div>
                    <div className="ctx-token">
                      <span className="ctx-token-k">峰值上下文</span>
                      <span className="ctx-token-v">{formatCount(summary.peak_context_tokens)}</span>
                    </div>
                    <div className="ctx-token">
                      <span className="ctx-token-k">上下文窗口</span>
                      <span className="ctx-token-v">{summary.context_window === null ? "—" : formatCount(summary.context_window)}</span>
                    </div>
                    <div className="ctx-token">
                      <span className="ctx-token-k">峰值占比</span>
                      <span className="ctx-token-v">{formatPercent(summary.peak_context_ratio)}</span>
                    </div>
                    <div className="ctx-token">
                      <span className="ctx-token-k">上下文压缩</span>
                      <span className="ctx-token-v">{formatCount(summary.compactions)}</span>
                    </div>
                    <div className="ctx-token">
                      <span className="ctx-token-k">子代理调用</span>
                      <span className="ctx-token-v">{formatCount(summary.subagent_calls)}</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          <section className="card ctx-panel">
            <div className="ctx-section-head">
              <div>
                <div className="ctx-section-title"><Clock size={15} aria-hidden="true" />扫描历史</div>
                <div className="hint">最近 {formatCount(runList.length)} 次扫描记录。</div>
              </div>
            </div>
            {runList.length === 0 ? (
              <div className="empty">
                <div className="glyph">◇</div>
                <div className="empty-title">尚无扫描记录</div>
                <div className="empty-sub">点击「立即扫描」或等待定时任务执行。</div>
              </div>
            ) : (
              <div className="ctx-runs">
                {runList.map((run) => <RunCard key={run.id} run={run} />)}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
