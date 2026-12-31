import test from "node:test";
import assert from "node:assert/strict";
import { createIngestTransport } from "../src/ingest-transport.js";
import { createRedisTransport, type RedisStreamClient } from "../src/redis-transport.js";
import type { NormalizedUsageEvent } from "../src/normalize.js";

interface RecordedCall {
  method: string;
  args: unknown[];
}

class FakeRedisClient {
  isOpen = true;
  calls: RecordedCall[] = [];
  xGroupCreateError: unknown = null;
  xReadGroupReply: unknown = null;
  xAutoClaimReply: unknown = { nextId: "0-0", messages: [], deletedMessages: [] };
  closeError: unknown = null;

  private record(method: string, args: unknown[]): void {
    this.calls.push({ method, args });
  }

  async xGroupCreate(...args: unknown[]): Promise<unknown> {
    this.record("xGroupCreate", args);
    if (this.xGroupCreateError) throw this.xGroupCreateError;
    return "OK";
  }

  async xReadGroup(...args: unknown[]): Promise<unknown> {
    this.record("xReadGroup", args);
    return this.xReadGroupReply;
  }

  async xAck(...args: unknown[]): Promise<unknown> {
    this.record("xAck", args);
    return 1;
  }

  async xAutoClaim(...args: unknown[]): Promise<unknown> {
    this.record("xAutoClaim", args);
    return this.xAutoClaimReply;
  }

  async close(): Promise<void> {
    this.record("close", []);
    if (this.closeError) throw this.closeError;
    this.isOpen = false;
  }

  destroy(): void {
    this.record("destroy", []);
    this.isOpen = false;
  }
}

function setup(client: FakeRedisClient = new FakeRedisClient()) {
  const transport = createRedisTransport(client as unknown as RedisStreamClient, {
    stream: "wechat:llm:usage:events",
    group: "usage-compute",
    consumer: "test-worker",
  });
  return { client, transport };
}

test("ensureGroup 以 0 MKSTREAM 创建消费组，并忽略 BUSYGROUP", async () => {
  const { client, transport } = setup();
  await transport.ensureGroup();
  assert.deepEqual(client.calls, [
    { method: "xGroupCreate", args: ["wechat:llm:usage:events", "usage-compute", "0", { MKSTREAM: true }] },
  ]);

  const busy = new FakeRedisClient();
  busy.xGroupCreateError = new Error("BUSYGROUP Consumer Group name already exists");
  const busyTransport = setup(busy).transport;
  await busyTransport.ensureGroup();

  const failing = new FakeRedisClient();
  failing.xGroupCreateError = new Error("NOAUTH Authentication required");
  const failingTransport = setup(failing).transport;
  await assert.rejects(() => failingTransport.ensureGroup(), /NOAUTH/);
});

test("readGroup 发送 XREADGROUP > 并展开 Redis 消息", async () => {
  const client = new FakeRedisClient();
  client.xReadGroupReply = [
    {
      name: "wechat:llm:usage:events",
      messages: [
        { id: "1000-0", message: { event: "{\"eventId\":\"evt-1\"}" } },
        { id: "1001-0", message: null },
        { id: "1002-0", message: { event: "{\"eventId\":\"evt-2\"}" } },
      ],
    },
  ];
  const { transport } = setup(client);
  const messages = await transport.readGroup({ count: 10, blockMs: 400 });
  assert.deepEqual(messages, [
    { id: "1000-0", fields: { event: "{\"eventId\":\"evt-1\"}" } },
    { id: "1002-0", fields: { event: "{\"eventId\":\"evt-2\"}" } },
  ]);
  assert.deepEqual(client.calls, [
    {
      method: "xReadGroup",
      args: ["usage-compute", "test-worker", [{ key: "wechat:llm:usage:events", id: ">" }], { COUNT: 10, BLOCK: 400 }],
    },
  ]);
  assert.deepEqual(messages[0].fields, { event: "{\"eventId\":\"evt-1\"}" });
});

test("readGroup 将空回复归一为空数组", async () => {
  for (const reply of [null, undefined, [], [{ name: "wechat:llm:usage:events", messages: [] }]]) {
    const client = new FakeRedisClient();
    client.xReadGroupReply = reply;
    const { transport } = setup(client);
    assert.deepEqual(await transport.readGroup({ count: 5, blockMs: 50 }), []);
  }
});

test("ack 仅在有待确认 id 时调用 XACK", async () => {
  const { client, transport } = setup();
  await transport.ack([]);
  assert.deepEqual(client.calls, []);
  await transport.ack(["1000-0", "1001-0"]);
  assert.deepEqual(client.calls, [
    { method: "xAck", args: ["wechat:llm:usage:events", "usage-compute", ["1000-0", "1001-0"]] },
  ]);
});

test("autoClaim 从 0 开始回收 pending 并过滤已删除消息", async () => {
  const client = new FakeRedisClient();
  client.xAutoClaimReply = {
    nextId: "0-0",
    messages: [
      { id: "2000-0", message: { event: "{\"eventId\":\"evt-claimed\"}" } },
      null,
      { id: "2001-0", message: null },
    ],
    deletedMessages: ["2001-0"],
  };
  const { transport } = setup(client);
  const messages = await transport.autoClaim({ idleMs: 2000, count: 50 });
  assert.deepEqual(messages, [
    { id: "2000-0", fields: { event: "{\"eventId\":\"evt-claimed\"}" } },
  ]);
  assert.deepEqual(client.calls, [
    {
      method: "xAutoClaim",
      args: ["wechat:llm:usage:events", "usage-compute", "test-worker", 2000, "0", { COUNT: 50 }],
    },
  ]);
});

test("close 在已连接时优雅关闭，未连接或 close 失败时销毁客户端", async () => {
  const open = new FakeRedisClient();
  const openTransport = setup(open).transport;
  await openTransport.close();
  assert.deepEqual(open.calls.map((call) => call.method), ["close"]);
  assert.equal(open.isOpen, false);

  const closed = new FakeRedisClient();
  closed.isOpen = false;
  const closedTransport = setup(closed).transport;
  await closedTransport.close();
  assert.deepEqual(closed.calls.map((call) => call.method), ["destroy"]);

  const failing = new FakeRedisClient();
  failing.closeError = new Error("socket gone");
  const failingTransport = setup(failing).transport;
  await failingTransport.close();
  assert.deepEqual(failing.calls.map((call) => call.method), ["close", "destroy"]);
  assert.equal(failing.isOpen, false);
});

function sampleEvent(eventId: string): NormalizedUsageEvent {
  return {
    eventId,
    ts: 1766490000000,
    accountId: "u0001",
    modelAlias: "default",
    providerName: "provider-a",
    upstreamModel: "model-a-1",
    targetId: 1,
    routingBucket: 37,
    status: "ok",
    httpStatus: 200,
    promptTokens: 12,
    cacheCreationTokens: null,
    cacheReadTokens: null,
    completionTokens: 34,
    totalTokens: 46,
    inputPricePerM: 0.15,
    outputPricePerM: 0.6,
    cacheCreationPricePerM: null,
    cacheReadPricePerM: null,
    pricePeriod: "off_peak",
    currency: "USD",
    priceVersion: "v1",
    durationMs: 1234,
    ttftMs: 120,
    error: null,
    endpoint: "/v1/chat/completions",
    stream: true,
    costMicros: 22,
  };
}

test("ingest POST 携带内部 token 与 JSON 请求体", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  let lastResponse: Response | null = null;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    lastResponse = new Response(JSON.stringify({ ok: true, accepted: 1, duplicates: 0, invalid: 0 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    return lastResponse;
  }) as typeof fetch;
  const transport = createIngestTransport({
    url: "http://hub.test/internal/usage/ingest",
    token: "test-internal-token",
    fetchImpl,
  });
  const events = [sampleEvent("evt-1"), sampleEvent("evt-2")];
  const response = await transport.post(events);
  assert.deepEqual(response, { status: 200 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "http://hub.test/internal/usage/ingest");
  assert.equal(requests[0].init.method, "POST");
  const headers = requests[0].init.headers as Record<string, string>;
  assert.equal(headers["content-type"], "application/json");
  assert.equal(headers["x-hub-internal-token"], "test-internal-token");
  assert.equal("authorization" in headers, false);
  const body = JSON.parse(String(requests[0].init.body));
  assert.deepEqual(body, { events });
  assert.ok(requests[0].init.signal instanceof AbortSignal);
  assert.equal(lastResponse!.bodyUsed, true);
});

test("ingest 对非 2xx 返回状态码而不抛出，网络错误向上抛出", async () => {
  const failingFetch = (async () =>
    new Response("internal error", { status: 500 })) as unknown as typeof fetch;
  const transport = createIngestTransport({
    url: "http://hub.test/internal/usage/ingest",
    token: "test-internal-token",
    fetchImpl: failingFetch,
  });
  assert.deepEqual(await transport.post([sampleEvent("evt-1")]), { status: 500 });

  const networkFetch = (async () => {
    throw new Error("fetch failed");
  }) as unknown as typeof fetch;
  const networkTransport = createIngestTransport({
    url: "http://hub.test/internal/usage/ingest",
    token: "test-internal-token",
    fetchImpl: networkFetch,
  });
  await assert.rejects(() => networkTransport.post([sampleEvent("evt-1")]), /fetch failed/);
});
