import test from "node:test";
import assert from "node:assert/strict";
import type { ContextMcpMemberStat, ContextMcpServerStat, ContextSkillStat } from "../src/api.ts";
import {
  activationRate,
  agentStatusLabel,
  filterSkillStats,
  formatCount,
  formatDateTime,
  formatDurationSeconds,
  formatPercent,
  matchMemberMcpStats,
  memberMcpTotals,
  percentWidth,
  scanStatusLabel,
  scanStatusTone,
  skillStatForName,
  sortMcpServerStats,
  sortSkillStats,
  topTools,
} from "../src/context-stats.ts";

function skillOf(partial: Partial<ContextSkillStat> & { name: string }): ContextSkillStat {
  return {
    in_market: true,
    installed_agents: 0,
    configured_agents: 0,
    exposed_agents: 0,
    activated_agents: 0,
    activation_rate: null,
    tool_calls: 0,
    user_invocations: 0,
    failed_calls: 0,
    calls: 0,
    last_used_at: null,
    ...partial,
  };
}

function mcpOf(partial: Partial<ContextMcpMemberStat> & { member_id: number; server_name: string }): ContextMcpMemberStat {
  return {
    user_unique_id: "u-test",
    configured_name: null,
    configured: true,
    calls: 0,
    distinct_tools: 0,
    tools: [],
    last_used_at: null,
    ...partial,
  };
}

function serverOf(
  partial: Partial<ContextMcpServerStat> & { server_name: string },
): ContextMcpServerStat {
  return {
    configured_names: [],
    configured_agents: 0,
    used_agents: 0,
    calls: 0,
    distinct_tools: 0,
    tools: [],
    last_used_at: null,
    ...partial,
  };
}

test("formatPercent 处理空值与四舍五入", () => {
  assert.equal(formatPercent(null), "—");
  assert.equal(formatPercent(undefined), "—");
  assert.equal(formatPercent(Number.NaN), "—");
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatPercent(1), "100%");
  assert.equal(formatPercent(0.5), "50%");
  assert.equal(formatPercent(0.6667), "66.7%");
  assert.equal(formatPercent(0.12345), "12.3%");
  assert.equal(formatPercent(0.999), "99.9%");
  assert.equal(formatPercent(0.0001), "0%");
  assert.equal(formatPercent(1.4), "100%");
  assert.equal(formatPercent(-0.2), "0%");
});

test("formatCount 输出千分位并兜底空值", () => {
  assert.equal(formatCount(0), "0");
  assert.equal(formatCount(7), "7");
  assert.equal(formatCount(1234), "1,234");
  assert.equal(formatCount(1234567), "1,234,567");
  assert.equal(formatCount(12.6), "13");
  assert.equal(formatCount(null), "—");
  assert.equal(formatCount(undefined), "—");
  assert.equal(formatCount(Number.NaN), "—");
});

test("formatDateTime 与 formatDurationSeconds 处理秒级时间戳", () => {
  assert.equal(formatDateTime(null), "—");
  assert.equal(formatDateTime(0), "—");
  assert.equal(formatDateTime(-1), "—");
  assert.match(formatDateTime(1798092440), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(formatDurationSeconds(100, 145), "45 秒");
  assert.equal(formatDurationSeconds(100, 200), "1 分 40 秒");
  assert.equal(formatDurationSeconds(100, 220), "2 分钟");
  assert.equal(formatDurationSeconds(100, 3820), "1 小时 2 分");
  assert.equal(formatDurationSeconds(100, 3700), "1 小时");
  assert.equal(formatDurationSeconds(null, 100), "—");
  assert.equal(formatDurationSeconds(100, null), "—");
  assert.equal(formatDurationSeconds(200, 100), "—");
});

test("activationRate 与 percentWidth 处理零分母和越界值", () => {
  assert.equal(activationRate(0, 0), null);
  assert.equal(activationRate(3, 0), null);
  assert.equal(activationRate(0, 5), 0);
  assert.equal(activationRate(3, 6), 0.5);
  assert.equal(activationRate(5, 2), 1);
  assert.ok(Math.abs((activationRate(1, 3) ?? 0) - 1 / 3) < 1e-9);
  assert.equal(percentWidth(null), 0);
  assert.equal(percentWidth(0.6667), 67);
  assert.equal(percentWidth(2), 100);
  assert.equal(percentWidth(-1), 0);
});

test("sortSkillStats 按调用量、暴露数与名称排序且不修改入参", () => {
  const list = [
    skillOf({ name: "zeta", calls: 2, exposed_agents: 1 }),
    skillOf({ name: "beta", calls: 2, exposed_agents: 5 }),
    skillOf({ name: "alpha", calls: 1 }),
    skillOf({ name: "delta", calls: 0, exposed_agents: 10 }),
  ];
  const original = list.map((item) => item.name);
  const sorted = sortSkillStats(list);
  assert.deepEqual(sorted.map((item) => item.name), ["beta", "zeta", "alpha", "delta"]);
  assert.deepEqual(list.map((item) => item.name), original);
});

test("sortMcpServerStats 按调用量、使用成员数与名称排序", () => {
  const list = [
    serverOf({ server_name: "bravo", calls: 5, used_agents: 1 }),
    serverOf({ server_name: "charlie", calls: 5, used_agents: 3 }),
    serverOf({ server_name: "alpha", calls: 5, used_agents: 1 }),
    serverOf({ server_name: "delta", calls: 9, used_agents: 0 }),
  ];
  const sorted = sortMcpServerStats(list);
  assert.deepEqual(sorted.map((item) => item.server_name), ["delta", "charlie", "alpha", "bravo"]);
});

test("topTools 按调用量取前 N 项并兜底非法上限", () => {
  const list = [
    { name: "tool-b", calls: 3 },
    { name: "tool-a", calls: 3 },
    { name: "tool-c", calls: 9 },
    { name: "tool-d", calls: 1 },
  ];
  const original = list.map((item) => item.name);
  assert.deepEqual(topTools(list, 2).map((item) => item.name), ["tool-c", "tool-a"]);
  assert.deepEqual(topTools(list, 10).map((item) => item.name), ["tool-c", "tool-a", "tool-b", "tool-d"]);
  assert.deepEqual(topTools(list, 0), []);
  assert.deepEqual(topTools(list, -3), []);
  assert.equal(topTools(list, 2.9).length, 2);
  assert.deepEqual(list.map((item) => item.name), original);
});

test("matchMemberMcpStats 优先匹配配置名并按 server_name 回退", () => {
  const stats = [
    mcpOf({
      member_id: 1,
      server_name: "shared-server",
      configured_name: "简道云",
      calls: 7,
      distinct_tools: 2,
      tools: [
        { name: "query", calls: 5 },
        { name: "form", calls: 2 },
      ],
      last_used_at: 100,
    }),
    mcpOf({
      member_id: 1,
      server_name: "docs-server",
      configured_name: null,
      calls: 4,
      distinct_tools: 1,
      tools: [{ name: "search", calls: 4 }],
      last_used_at: 200,
    }),
    mcpOf({
      member_id: 2,
      server_name: "shared-server",
      configured_name: "简道云",
      calls: 99,
      distinct_tools: 1,
      tools: [{ name: "query", calls: 99 }],
    }),
  ];
  const exact = matchMemberMcpStats(stats, 1, { name: "简道云", server_name: "other-server" });
  assert.equal(exact?.calls, 7);
  const fallback = matchMemberMcpStats(stats, 1, { name: "任意配置名", server_name: "docs-server" });
  assert.equal(fallback?.calls, 4);
  assert.equal(fallback?.tools[0]?.name, "search");
  assert.equal(matchMemberMcpStats(stats, 1, { name: "不存在", server_name: "missing" }), null);
  assert.equal(matchMemberMcpStats(stats, 3, { name: "简道云", server_name: "shared-server" }), null);
});

test("matchMemberMcpStats 合并同一 server_name 的多条记录", () => {
  const stats = [
    mcpOf({
      member_id: 5,
      server_name: "shared-server",
      configured_name: "配置甲",
      calls: 2,
      distinct_tools: 1,
      tools: [{ name: "query", calls: 2 }],
      last_used_at: 100,
    }),
    mcpOf({
      member_id: 5,
      server_name: "shared-server",
      configured_name: "配置乙",
      calls: 3,
      distinct_tools: 2,
      tools: [
        { name: "query", calls: 1 },
        { name: "form", calls: 2 },
      ],
      last_used_at: 300,
    }),
  ];
  const merged = matchMemberMcpStats(stats, 5, { name: "未命中", server_name: "shared-server" });
  assert.ok(merged);
  assert.equal(merged?.calls, 5);
  assert.equal(merged?.distinct_tools, 2);
  assert.equal(merged?.last_used_at, 300);
  assert.deepEqual(
    merged?.tools.map((tool) => ({ name: tool.name, calls: tool.calls })),
    [
      { name: "query", calls: 3 },
      { name: "form", calls: 2 },
    ],
  );
});

test("memberMcpTotals 汇总成员调用量与去重工具数", () => {
  const stats = [
    mcpOf({
      member_id: 7,
      server_name: "a",
      calls: 2,
      tools: [{ name: "query", calls: 2 }],
    }),
    mcpOf({
      member_id: 7,
      server_name: "b",
      calls: 3,
      tools: [
        { name: "query", calls: 1 },
        { name: "form", calls: 2 },
      ],
    }),
    mcpOf({
      member_id: 8,
      server_name: "c",
      calls: 50,
      tools: [{ name: "other", calls: 50 }],
    }),
  ];
  assert.deepEqual(memberMcpTotals(stats, 7), { calls: 5, distinct_tools: 2 });
  assert.deepEqual(memberMcpTotals(stats, 9), { calls: 0, distinct_tools: 0 });
});

test("filterSkillStats 与 skillStatForName 支持市场、激活与搜索过滤", () => {
  const list = [
    skillOf({ name: "verify", in_market: true, activated_agents: 2 }),
    skillOf({ name: "legacy-check", in_market: true, activated_agents: 0 }),
    skillOf({ name: "private-helper", in_market: false, activated_agents: 1 }),
  ];
  assert.deepEqual(filterSkillStats(list, "all").map((item) => item.name), ["verify", "legacy-check", "private-helper"]);
  assert.deepEqual(filterSkillStats(list, "market").map((item) => item.name), ["verify", "legacy-check"]);
  assert.deepEqual(filterSkillStats(list, "non_market").map((item) => item.name), ["private-helper"]);
  assert.deepEqual(filterSkillStats(list, "activated").map((item) => item.name), ["verify", "private-helper"]);
  assert.deepEqual(filterSkillStats(list, "inactive").map((item) => item.name), ["legacy-check"]);
  assert.deepEqual(filterSkillStats(list, "all", "LEGACY").map((item) => item.name), ["legacy-check"]);
  assert.equal(skillStatForName(list, "verify")?.activated_agents, 2);
  assert.equal(skillStatForName(list, "missing"), null);
});

test("扫描与成员状态文案稳定", () => {
  assert.equal(scanStatusLabel(null), "尚未扫描");
  assert.equal(scanStatusLabel("running"), "扫描中");
  assert.equal(scanStatusLabel("ok"), "扫描完成");
  assert.equal(scanStatusLabel("partial"), "部分成功");
  assert.equal(scanStatusLabel("failed"), "扫描失败");
  assert.equal(scanStatusTone("ok"), "ok");
  assert.equal(scanStatusTone("partial"), "warn");
  assert.equal(scanStatusTone("running"), "warn");
  assert.equal(scanStatusTone("failed"), "err");
  assert.equal(scanStatusTone(null), "idle");
  assert.equal(agentStatusLabel("ok"), "正常");
  assert.equal(agentStatusLabel("offline"), "离线");
  assert.equal(agentStatusLabel("error"), "异常");
  assert.equal(agentStatusLabel("pending"), "待扫描");
});
