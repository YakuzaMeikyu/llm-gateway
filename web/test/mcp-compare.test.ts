import test from "node:test";
import assert from "node:assert/strict";
import {
  compareAgentEntrySummary,
  compareAgentSourceLabel,
  compareConflictCount,
  compareHeadersSummary,
  compareIssueCount,
  compareReasonLabels,
  compareStatusBadge,
  compareStatusLabel,
} from "../src/mcp-compare.ts";
import type { McpCompareResult } from "../src/api.ts";

function result(conflict: number, agentOnly: number, platformOnly: number): McpCompareResult {
  return {
    ok: true,
    member_id: 1,
    checked_at: 1,
    agent: { online: true, available: true, error: null, files: [] },
    platform: [],
    items: [],
    summary: {
      total: conflict + agentOnly + platformOnly,
      matched: 0,
      conflict,
      platform_only: platformOnly,
      agent_only: agentOnly,
      unknown: 0,
      agent_online: true,
    },
  };
}

test("MCP 比对状态、原因与徽章映射", () => {
  assert.equal(compareStatusLabel("matched"), "一致");
  assert.equal(compareStatusLabel("conflict"), "冲突");
  assert.equal(compareStatusLabel("platform_only"), "仅平台");
  assert.equal(compareStatusLabel("agent_only"), "仅 Agent");
  assert.equal(compareStatusLabel("unknown"), "无法比对");
  assert.equal(compareStatusBadge("matched"), "sent");
  assert.equal(compareStatusBadge("conflict"), "failed");
  assert.equal(compareStatusBadge("platform_only"), "queued");
  assert.equal(compareStatusBadge("agent_only"), "type");
  assert.equal(compareStatusBadge("unknown"), "duplicate");
  assert.deepEqual(compareReasonLabels(["url", "headers", "agent_unavailable"]), ["URL 不同", "Headers 不同", "Agent 不可达"]);
  assert.deepEqual(compareReasonLabels(["custom"]), ["custom"]);
});

test("MCP 比对计数与 Agent 条目摘要", () => {
  assert.equal(compareIssueCount(result(1, 2, 3)), 6);
  assert.equal(compareConflictCount(result(1, 2, 3)), 3);
  assert.equal(compareIssueCount(null), 0);
  assert.equal(compareConflictCount(null), 0);
  assert.equal(compareAgentSourceLabel({ source: "platform" }), "平台下发");
  assert.equal(compareAgentSourceLabel({ source: "agent" }), "Agent 自建");
  assert.equal(compareAgentEntrySummary({ transport: "streamable-http", url: "https://x/mcp", url_unresolved: false, command: null }), "https://x/mcp");
  assert.equal(compareAgentEntrySummary({ transport: "stdio", url: null, url_unresolved: false, command: "npx" }), "stdio: npx");
  assert.equal(compareAgentEntrySummary({ transport: "streamable-http", url: null, url_unresolved: true, command: null }), "URL 为未解析的动态表达式");
  assert.equal(compareHeadersSummary(["Authorization"]), "1 项（Authorization）");
  assert.equal(compareHeadersSummary([]), "无");
});
