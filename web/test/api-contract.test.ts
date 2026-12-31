import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { api } from "../src/api.ts";

interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

interface ServerRoute {
  method: string;
  path: string;
}

function serverRoutes(): ServerRoute[] {
  return JSON.parse(readFileSync(new URL("./hub-routes.json", import.meta.url), "utf8")) as ServerRoute[];
}

function routePattern(path: string): RegExp {
  const escaped = path
    .split("/")
    .map((segment) => (segment.startsWith(":") ? "[^/]+" : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("/");
  return new RegExp(`^${escaped}$`);
}

function requestPath(url: string): string {
  return url.split("?")[0];
}

async function withStubbedFetch<T>(
  responder: (url: string, init: RequestInit | undefined) => Promise<Response> | Response,
  run: (requests: CapturedRequest[]) => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  const requests: CapturedRequest[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    requests.push({ url, method: (init?.method ?? "GET").toUpperCase(), headers, body: init?.body });
    return responder(url, init);
  }) as typeof fetch;
  try {
    return await run(requests);
  } finally {
    globalThis.fetch = original;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function invocations(): Array<[string, () => Promise<unknown>]> {
  const file = new File(["skill-bytes"], "demo-skill.zip", { type: "application/zip" });
  return [
    ["health", () => api.health()],
    ["overview", () => api.overview()],
    ["containers", () => api.containers()],
    ["agentStatuses", () => api.agentStatuses()],
    ["updateAgentRollout", () => api.updateAgentRollout({ stable_image: "img:1" })],
    ["members", () => api.members("al ice", true)],
    ["createMember", () => api.createMember({ real_name: "张三", note: "x" })],
    ["updateMember", () => api.updateMember(3, { enabled: false })],
    ["syncDirectory", () => api.syncDirectory()],
    ["directorySuggestions", () => api.directorySuggestions()],
    ["attachAccount", () => api.attachAccount(11, 22)],
    ["detachAccount", () => api.detachAccount(11)],
    ["memberAccounts", () => api.memberAccounts(3)],
    ["upsertMemberAccount", () => api.upsertMemberAccount(3, { application: "wechat", platformUserId: "u1", extraInfo: { a: 1 } })],
    ["deleteMemberAccount", () => api.deleteMemberAccount(3, 11)],
    ["createBind", () => api.createBind(3)],
    ["bindSession", () => api.bindSession(5)],
    ["bindQr", () => api.bindQr(5)],
    ["cancelBind", () => api.cancelBind(5)],
    ["refreshBind", () => api.refreshBind(5)],
    ["moveAccount", () => api.moveAccount(11, 22)],
    ["providers", () => api.providers()],
    ["createProvider", () => api.createProvider({} as never)],
    ["updateProvider", () => api.updateProvider(7, { enabled: true })],
    ["deleteProvider", () => api.deleteProvider(7)],
    ["modelConfig", () => api.modelConfig()],
    ["pricingPresets", () => api.pricingPresets()],
    ["cnHolidays", () => api.cnHolidays(true)],
    ["targets", () => api.targets()],
    ["createTarget", () => api.createTarget({} as never)],
    ["updateTarget", () => api.updateTarget(8, { weight: 60 })],
    ["deleteTarget", () => api.deleteTarget(8)],
    ["usageStats", () => api.usageStats({
      from: 1000,
      to: 2000,
      accountId: "acct-1",
      targetId: 8,
      status: "ok",
      pricePeriod: "peak",
      tzOffset: -480,
      recent: 20,
    })],
    ["skills", () => api.skills(9)],
    ["skill", () => api.skill(4)],
    ["createSkill", () => api.createSkill({} as never)],
    ["importSkill", () => api.importSkill(file, 9)],
    ["updateSkill", () => api.updateSkill(4, {} as never)],
    ["deleteSkill", () => api.deleteSkill(4)],
    ["skillVersions", () => api.skillVersions(4)],
    ["skillDiff", () => api.skillDiff(4, 1, 2)],
    ["skillRollout", () => api.skillRollout(4)],
    ["updateSkillRollout", () => api.updateSkillRollout(4, {})],
    ["activateSkillVersion", () => api.activateSkillVersion(4, 12, { reason: "test" })],
    ["setMemberSkillVersion", () => api.setMemberSkillVersion(3, 4, null, "rollback")],
    ["memberSkills", () => api.memberSkills(3)],
    ["installSkill", () => api.installSkill(3, 4)],
    ["uninstallSkill", () => api.uninstallSkill(3, 4)],
    ["mcpServers", () => api.mcpServers(3)],
    ["createMcpServer", () => api.createMcpServer({} as never)],
    ["updateMcpServer", () => api.updateMcpServer(6, { enabled: false })],
    ["deleteMcpServer", () => api.deleteMcpServer(6)],
    ["probeMcpServer", () => api.probeMcpServer(6)],
    ["probeMcp", () => api.probeMcp({ url: "https://example.test/mcp" })],
    ["importMcp", () => api.importMcp({ input: "{}", scope: "member", memberId: 3 })],
    ["mcpCompare", () => api.mcpCompare(3)],
    ["deleteAgentMcp", () => api.deleteAgentMcp(3, "demo")],
    ["contextStats", () => api.contextStats()],
    ["updateContextStatsConfig", () => api.updateContextStatsConfig({ enabled: true, interval_minutes: 30 })],
    ["scanContextStats", () => api.scanContextStats()],
    ["versionInfo", () => api.versionInfo()],
    ["createGitRepo", () => api.createGitRepo({} as never)],
    ["updateGitRepo", () => api.updateGitRepo("repo-1", { enabled: false })],
    ["deleteGitRepo", () => api.deleteGitRepo("repo-1")],
    ["syncGitRepo", () => api.syncGitRepo("repo-1", { ref: "main" })],
    ["importSkillFromSnapshot", () => api.importSkillFromSnapshot({ snapshot_id: "snap-1", member_id: 3 })],
    ["createRelease", () => api.createRelease({} as never)],
    ["applyRelease", () => api.applyRelease("rel-1", { target: "stable", weight: 25 })],
  ];
}

test("api 的每个方法都被契约测试覆盖且请求命中 Hub 路由契约", async () => {
  const table = invocations();
  const invokedKeys = table.map(([key]) => key);
  assert.deepEqual([...new Set(invokedKeys)].sort(), Object.keys(api).sort(), "api 方法新增或删除后需同步契约测试");
  assert.equal(invokedKeys.length, new Set(invokedKeys).size, "每个 api 方法只应在覆盖表中出现一次");

  const routes = serverRoutes();
  assert.ok(routes.length > 50, "hub-routes.json 应包含 Hub 路由快照");
  const missing: string[] = [];

  await withStubbedFetch(
    () => jsonResponse({ ok: true }),
    async (requests) => {
      for (const [key, invoke] of table) {
        const before = requests.length;
        await invoke();
        assert.equal(requests.length, before + 1, `${key} 应发起一次请求`);
        const request = requests[before];
        const path = requestPath(request.url);
        const matched = routes.some((route) => route.method === request.method && routePattern(route.path).test(path));
        if (!matched) missing.push(`${key}: ${request.method} ${path}`);
      }
    },
  );
  assert.deepEqual(missing, [], `以下前端请求没有对应的 Hub 路由：\n${missing.join("\n")}`);
});

test("请求方法、路径、查询串与请求体符合 API 契约", async () => {
  await withStubbedFetch(
    () => jsonResponse({ ok: true }),
    async (requests) => {
      const file = new File(["skill-bytes"], "demo-skill.zip", { type: "application/zip" });
      await api.health();
      await api.members();
      await api.members("al ice", true);
      await api.cnHolidays();
      await api.cnHolidays(true);
      await api.skills();
      await api.skills(9);
      await api.skillDiff(4);
      await api.skillDiff(4, 3);
      await api.skillDiff(4, undefined, 5);
      await api.mcpServers();
      await api.mcpServers(3);
      await api.usageStats({ from: 1, to: 2, bucket: "hour", pricePeriod: "off_peak" });
      await api.importSkill(file);
      await api.importSkill(file, 9);
      await api.syncGitRepo("repo-1");
      await api.syncGitRepo("repo-1", { ref: "dev" });
      await api.updateGitRepo("repo-1", { enabled: true });
      await api.applyRelease(7, { target: "candidate" });
      await api.attachAccount(11, 22);
      await api.createTarget({ providerId: 2, upstreamModel: "gpt-test", weight: 50 });

      const [health, membersEmpty, membersQuery, holidays, holidaysRefresh, skills, skillsQuery, diffDefault, diffFrom, diffTo, mcp, mcpQuery, usage, importPlain, importMember, syncDefault, syncRef, repoPatch, apply, attach, createTarget] = requests;

      assert.equal(health.method, "GET");
      assert.equal(health.url, "/healthz");
      assert.equal(health.headers["content-type"], "application/json");

      assert.equal(membersEmpty.url, "/api/members?");
      assert.equal(membersQuery.url, "/api/members?search=al+ice&includeDisabled=1");
      assert.equal(holidays.url, "/api/llm/holidays/cn");
      assert.equal(holidaysRefresh.url, "/api/llm/holidays/cn?refresh=1");
      assert.equal(skills.url, "/api/skills");
      assert.equal(skillsQuery.url, "/api/skills?memberId=9");
      assert.equal(diffDefault.url, "/api/skills/4/diff");
      assert.equal(diffFrom.url, "/api/skills/4/diff?from=3");
      assert.equal(diffTo.url, "/api/skills/4/diff?to=5");
      assert.equal(mcp.url, "/api/mcp/servers");
      assert.equal(mcpQuery.url, "/api/mcp/servers?memberId=3");
      assert.equal(usage.url, "/api/llm/usage/stats?from=1&to=2&pricePeriod=off_peak&bucket=hour");
      assert.equal(usage.method, "GET");

      assert.equal(importPlain.method, "POST");
      assert.equal(importPlain.url, "/api/skills/import?filename=demo-skill.zip");
      assert.equal(importPlain.headers["content-type"], "application/octet-stream");
      assert.equal(importPlain.body, file);
      assert.equal(importMember.url, "/api/skills/import?filename=demo-skill.zip&memberId=9");

      assert.equal(syncDefault.method, "POST");
      assert.equal(syncDefault.url, "/api/version-info/repos/repo-1/sync");
      assert.equal(syncDefault.body, "{}");
      assert.equal(syncRef.body, JSON.stringify({ ref: "dev" }));

      assert.equal(repoPatch.method, "PATCH");
      assert.equal(repoPatch.url, "/api/version-info/repos/repo-1");
      assert.equal(repoPatch.body, JSON.stringify({ enabled: true }));

      assert.equal(apply.method, "POST");
      assert.equal(apply.url, "/api/version-info/releases/7/apply");
      assert.equal(apply.body, JSON.stringify({ target: "candidate" }));

      assert.equal(attach.method, "POST");
      assert.equal(attach.url, "/api/directory/accounts/11/attach");
      assert.equal(attach.body, JSON.stringify({ memberId: 22 }));

      assert.equal(createTarget.method, "POST");
      assert.equal(createTarget.url, "/api/llm/targets");
      assert.equal(createTarget.body, JSON.stringify({ providerId: 2, upstreamModel: "gpt-test", weight: 50 }));
    },
  );
});

test("成功响应解析 JSON，空响应体回退为空对象", async () => {
  await withStubbedFetch(
    () => jsonResponse({ demo: "value" }),
    async () => {
      const result = await api.overview();
      assert.deepEqual(result, { demo: "value" });
    },
  );
  await withStubbedFetch(
    () => new Response("", { status: 200 }),
    async () => {
      const result = await api.health();
      assert.deepEqual(result, {});
    },
  );
});

test("失败响应优先使用服务端 error 字段，非 JSON 错误回退 HTTP 状态码", async () => {
  await withStubbedFetch(
    () => jsonResponse({ error: "参数无效" }, 400),
    async () => {
      await assert.rejects(api.health(), { message: "参数无效" });
    },
  );
  await withStubbedFetch(
    () => new Response("gateway unavailable", { status: 502, headers: { "Content-Type": "text/plain" } }),
    async () => {
      await assert.rejects(api.health(), { message: "HTTP 502" });
    },
  );
  await withStubbedFetch(
    () => jsonResponse({}, 404),
    async () => {
      await assert.rejects(api.health(), { message: "HTTP 404" });
    },
  );
});

test("MCP 配置比对与 Agent 侧删除请求路径、查询串与请求体符合契约", async () => {
  await withStubbedFetch(
    () => jsonResponse({ ok: true }),
    async (requests) => {
      await api.mcpCompare(9);
      await api.deleteAgentMcp(9, "agent-extra");
      assert.equal(requests[0].method, "GET");
      assert.equal(requests[0].url, "/api/mcp/compare?memberId=9");
      assert.equal(requests[1].method, "POST");
      assert.equal(requests[1].url, "/api/mcp/agent/delete");
      assert.equal(requests[1].body, JSON.stringify({ memberId: 9, serverName: "agent-extra" }));
    },
  );
});
