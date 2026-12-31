import type { McpCompareAgentItem, McpCompareItem, McpCompareResult, McpCompareStatus } from "./api";

export const MCP_COMPARE_STATUS_LABEL: Record<McpCompareStatus, string> = {
  matched: "一致",
  conflict: "冲突",
  platform_only: "仅平台",
  agent_only: "仅 Agent",
  unknown: "无法比对",
};

export const MCP_COMPARE_STATUS_BADGE: Record<McpCompareStatus, string> = {
  matched: "sent",
  conflict: "failed",
  platform_only: "queued",
  agent_only: "type",
  unknown: "duplicate",
};

export const MCP_COMPARE_REASON_LABEL: Record<string, string> = {
  url: "URL 不同",
  headers: "Headers 不同",
  transport: "传输方式不同",
  command: "启动命令不同",
  config: "配置摘要不同",
  duplicate: "Agent 侧同名重复",
  platform_duplicate: "平台侧 serverName 重复",
  agent_disabled: "Agent 侧条目已停用",
  agent_unavailable: "Agent 不可达",
};

export function compareStatusLabel(status: McpCompareStatus): string {
  return MCP_COMPARE_STATUS_LABEL[status] ?? status;
}

export function compareStatusBadge(status: McpCompareStatus): string {
  return MCP_COMPARE_STATUS_BADGE[status] ?? "unbound";
}

export function compareReasonLabels(reasons: string[]): string[] {
  return reasons.map((reason) => MCP_COMPARE_REASON_LABEL[reason] ?? reason);
}

export function compareIssueCount(result: McpCompareResult | null): number {
  if (!result) return 0;
  return result.summary.conflict + result.summary.agent_only + result.summary.platform_only;
}

export function compareConflictCount(result: McpCompareResult | null): number {
  if (!result) return 0;
  return result.summary.conflict + result.summary.agent_only;
}

export function compareItemKey(item: Pick<McpCompareItem, "server_name">): string {
  return item.server_name;
}

export function compareAgentSourceLabel(entry: Pick<McpCompareAgentItem, "source">): string {
  return entry.source === "platform" ? "平台下发" : "Agent 自建";
}

export function compareAgentEntrySummary(entry: Pick<McpCompareAgentItem, "transport" | "url" | "url_unresolved" | "command">): string {
  if (entry.transport === "stdio") return entry.command ? `stdio: ${entry.command}` : "stdio";
  if (entry.url) return entry.url;
  if (entry.url_unresolved) return "URL 为未解析的动态表达式";
  return entry.transport;
}

export function compareHeadersSummary(headerNames: string[]): string {
  return headerNames.length > 0 ? `${headerNames.length} 项（${headerNames.join("、")}）` : "无";
}
