import type {
  ContextAgentStatus,
  ContextMcpMemberStat,
  ContextMcpServerStat,
  ContextScanStatus,
  ContextSkillStat,
} from "./api";

const DASH = "—";
const countFormatter = new Intl.NumberFormat("zh-CN");

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatPercent(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return DASH;
  const clamped = Math.max(0, Math.min(1, rate));
  const value = Math.round(clamped * 1000) / 10;
  if (value === Math.round(value)) return `${Math.round(value)}%`;
  return `${value.toFixed(1)}%`;
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  return countFormatter.format(Math.round(value));
}

export function formatDateTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return DASH;
  const date = new Date(seconds * 1000);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatDurationSeconds(
  start: number | null | undefined,
  end: number | null | undefined,
): string {
  if (
    start === null ||
    start === undefined ||
    end === null ||
    end === undefined ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end < start
  ) {
    return DASH;
  }
  const total = Math.round(end - start);
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}

export function activationRate(activated: number, exposed: number): number | null {
  if (!Number.isFinite(activated) || !Number.isFinite(exposed) || exposed <= 0) return null;
  return Math.max(0, Math.min(1, activated / exposed));
}

export function percentWidth(rate: number | null | undefined): number {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return 0;
  return Math.round(Math.max(0, Math.min(1, rate)) * 100);
}

export function sortSkillStats(list: readonly ContextSkillStat[]): ContextSkillStat[] {
  return [...list].sort(
    (a, b) =>
      b.calls - a.calls ||
      b.exposed_agents - a.exposed_agents ||
      a.name.localeCompare(b.name, "zh-Hans-CN"),
  );
}

export function sortMcpServerStats(list: readonly ContextMcpServerStat[]): ContextMcpServerStat[] {
  return [...list].sort(
    (a, b) =>
      b.calls - a.calls ||
      b.used_agents - a.used_agents ||
      a.server_name.localeCompare(b.server_name, "zh-Hans-CN"),
  );
}

export function topTools<T extends { name: string; calls: number }>(
  list: readonly T[],
  limit: number,
): T[] {
  if (!Number.isFinite(limit) || limit <= 0) return [];
  return [...list]
    .sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name, "zh-Hans-CN"))
    .slice(0, Math.floor(limit));
}

function mergeMcpStats(items: ContextMcpMemberStat[]): ContextMcpMemberStat {
  if (items.length === 1) return items[0];
  const calls = items.reduce((sum, item) => sum + item.calls, 0);
  const merged = new Map<string, number>();
  let lastUsedAt: number | null = null;
  for (const item of items) {
    for (const tool of item.tools) merged.set(tool.name, (merged.get(tool.name) ?? 0) + tool.calls);
    if (item.last_used_at !== null && (lastUsedAt === null || item.last_used_at > lastUsedAt)) {
      lastUsedAt = item.last_used_at;
    }
  }
  const tools = topTools(
    Array.from(merged, ([name, count]) => ({ name, calls: count })),
    Number.MAX_SAFE_INTEGER,
  );
  return {
    ...items[0],
    configured_name: null,
    calls,
    distinct_tools: tools.length,
    tools,
    last_used_at: lastUsedAt,
  };
}

export function matchMemberMcpStats(
  stats: readonly ContextMcpMemberStat[],
  memberId: number,
  config: { name: string; server_name: string },
): ContextMcpMemberStat | null {
  const scoped = stats.filter((item) => item.member_id === memberId);
  const exact = scoped.filter((item) => item.configured_name === config.name);
  if (exact.length > 0) return mergeMcpStats(exact);
  const byServer = scoped.filter((item) => item.server_name === config.server_name);
  if (byServer.length > 0) return mergeMcpStats(byServer);
  return null;
}

export function memberMcpTotals(
  stats: readonly ContextMcpMemberStat[],
  memberId: number,
): { calls: number; distinct_tools: number } {
  const scoped = stats.filter((item) => item.member_id === memberId);
  const tools = new Set<string>();
  let calls = 0;
  for (const item of scoped) {
    calls += item.calls;
    for (const tool of item.tools) tools.add(tool.name);
  }
  return { calls, distinct_tools: tools.size };
}

export type SkillStatFilter = "all" | "market" | "activated" | "inactive" | "non_market";

export function filterSkillStats(
  list: readonly ContextSkillStat[],
  filter: SkillStatFilter,
  search = "",
): ContextSkillStat[] {
  const keyword = search.trim().toLowerCase();
  return list.filter((item) => {
    if (filter === "market" && !item.in_market) return false;
    if (filter === "non_market" && item.in_market) return false;
    if (filter === "activated" && item.activated_agents <= 0) return false;
    if (filter === "inactive" && item.activated_agents > 0) return false;
    if (!keyword) return true;
    return item.name.toLowerCase().includes(keyword);
  });
}

export function skillStatForName(
  stats: readonly ContextSkillStat[],
  name: string,
): ContextSkillStat | null {
  return stats.find((item) => item.name === name) ?? null;
}

export function scanStatusLabel(status: ContextScanStatus | null | undefined): string {
  if (status === "ok") return "扫描完成";
  if (status === "partial") return "部分成功";
  if (status === "failed") return "扫描失败";
  if (status === "running") return "扫描中";
  return "尚未扫描";
}

export function scanStatusTone(status: ContextScanStatus | null | undefined): "ok" | "warn" | "err" | "idle" {
  if (status === "ok") return "ok";
  if (status === "partial" || status === "running") return "warn";
  if (status === "failed") return "err";
  return "idle";
}

export function agentStatusLabel(status: ContextAgentStatus | null | undefined): string {
  if (status === "ok") return "正常";
  if (status === "offline") return "离线";
  if (status === "error") return "异常";
  if (status === "pending") return "待扫描";
  return "未知";
}

export function agentStatusTone(status: ContextAgentStatus | null | undefined): "ok" | "warn" | "err" | "idle" {
  if (status === "ok") return "ok";
  if (status === "pending") return "warn";
  if (status === "error") return "err";
  if (status === "offline") return "idle";
  return "idle";
}
