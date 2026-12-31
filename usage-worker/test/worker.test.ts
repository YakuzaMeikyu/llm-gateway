import test from "node:test";
import assert from "node:assert/strict";
import { createIngestTransport } from "../src/ingest-transport.js";
import type { Logger } from "../src/logger.js";
import type { NormalizedUsageEvent } from "../src/normalize.js";
import {
  UsageWorker,
  type AutoClaimOptions,
  type IngestResponse,
  type IngestTransport,
  type ReadGroupOptions,
  type StreamMessage,
  type UsageRedis,
  type WorkerDeps,
  type WorkerOptions,
} from "../src/worker.js";

const TEST_NOW = 1766499999999;

const BASE_EVENT = {
  eventId: "evt-1",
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
  completionTokens: 34,
  totalTokens: 46,
  inputPricePerM: 0.15,
  outputPricePerM: 0.6,
  currency: "USD",
  priceVersion: "v1",
  durationMs: 1234,
  ttftMs: 120,
  error: null,
  endpoint: "/v1/chat/completions",
  stream: true,
};

const BASE_OPTIONS: WorkerOptions = {
  stream: "wechat:llm:usage:events",
  group: "usage-compute",
  consumer: "test-worker",
  batchSize: 50,
  blockMs: 400,
  claimIdleMs: 2000,
  claimIntervalMs: 30000,
  ingestRetryAttempts: 2,
  retryBaseDelayMs: 10,
  maxRetryDelayMs: 1000,
  loopErrorDelayMs: 5,
};

class FakeRedis implements UsageRedis {
  ensureGroupCalls = 0;
  ensureGroupFailures: unknown[] = [];
  readCalls: ReadGroupOptions[] = [];
  ackCalls: string[][] = [];
  ackFailures: unknown[] = [];
  claimCalls: AutoClaimOptions[] = [];
  claimQueue: StreamMessage[][] = [];
  readImpl: ((options: ReadGroupOptions, call: number) => Promise<StreamMessage[]>) | null = null;
  order: string[] = [];

  async ensureGroup(): Promise<void> {
    this.ensureGroupCalls += 1;
    this.order.push("ensure");
    if (this.ensureGroupFailures.length > 0) throw this.ensureGroupFailures.shift();
  }

  async readGroup(options: ReadGroupOptions): Promise<StreamMessage[]> {
    this.readCalls.push(options);
    this.order.push("read");
    if (this.readImpl) return this.readImpl(options, this.readCalls.length);
    return [];
  }

  async ack(ids: string[]): Promise<void> {
    this.order.push("ack");
    if (this.ackFailures.length > 0) throw this.ackFailures.shift();
    this.ackCalls.push([...ids]);
  }

  async autoClaim(options: AutoClaimOptions): Promise<StreamMessage[]> {
    this.claimCalls.push(options);
    this.order.push("claim");
    return this.claimQueue.shift() ?? [];
  }

  get ackedIds(): string[] {
    return this.ackCalls.flat();
  }
}

function fakeLogger() {
  const lines: string[] = [];
  const logger: Logger = {
    info: (message) => {
      lines.push(`INFO ${message}`);
    },
    warn: (message) => {
      lines.push(`WARN ${message}`);
    },
    error: (message) => {
      lines.push(`ERROR ${message}`);
    },
  };
  return { logger, lines, text: () => lines.join("\n") };
}

function setup(overrides: Partial<WorkerOptions> = {}, deps: Partial<WorkerDeps> = {}) {
  const redis = (deps.redis as FakeRedis | undefined) ?? new FakeRedis();
  const logs = fakeLogger();
  const sleeps: number[] = [];
  const worker = new UsageWorker(
    { ...BASE_OPTIONS, ...overrides },
    {
      redis,
      ingest: deps.ingest ?? { post: async () => ({ status: 200 }) },
      logger: deps.logger ?? logs.logger,
      now: deps.now ?? (() => TEST_NOW),
      sleep:
        deps.sleep ??
        (async (ms: number) => {
          sleeps.push(ms);
        }),
    },
  );
  return { worker, redis, logs, sleeps };
}

function message(id: string, event: Record<string, unknown>): StreamMessage {
  return { id, fields: { event: JSON.stringify(event) } };
}

function recordingIngest(
  handler: (events: NormalizedUsageEvent[], call: number) => IngestResponse | Promise<IngestResponse>,
) {
  const calls: NormalizedUsageEvent[][] = [];
  const transport: IngestTransport = {
    async post(events) {
      calls.push(events);
      return handler(events, calls.length);
    },
  };
  return { transport, calls };
}

function fakeFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
  requests: Array<{ url: string; init: RequestInit }> = [],
): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const record = { url: String(url), init: init ?? {} };
    requests.push(record);
    return handler(record.url, record.init);
  }) as typeof fetch;
}

test("processBatch 2xx：提交归一化事件并 ACK 整批消息", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const ingest = createIngestTransport({
    url: "http://hub.test/internal/usage/ingest",
    token: "test-internal-token",
    fetchImpl: fakeFetch(
      () =>
        new Response(JSON.stringify({ ok: true, accepted: 2, duplicates: 0, invalid: 0, results: [], resultsById: {} }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      requests,
    ),
  });
  const { worker, redis, logs } = setup({}, { ingest });
  const eventA = {
    ...BASE_EVENT,
    eventId: "evt-a",
    promptTokens: 3,
    completionTokens: 4,
    inputPricePerM: 0.5,
    outputPricePerM: 0.25,
    providerName: "  provider-a  ",
  };
  const messages: StreamMessage[] = [
    message("1-0", eventA),
    {
      id: "2-0",
      fields: {
        eventId: "evt-b",
        status: "error",
        ts: "1766490000000",
        targetId: "2",
        promptTokens: "0",
        completionTokens: "0",
        totalTokens: "0",
        inputPricePerM: "0.15",
        outputPricePerM: "0.6",
        error: " upstream_http_500 ",
        stream: "false",
      },
    },
  ];
  const outcome = await worker.processBatch(messages);
  assert.deepEqual(outcome, { received: 2, valid: 2, invalid: 0, acked: 2, delivered: true });
  assert.deepEqual(redis.ackCalls, [["1-0", "2-0"]]);
  assert.equal(worker.isProcessing, false);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "http://hub.test/internal/usage/ingest");
  assert.equal(requests[0].init.method, "POST");
  const headers = requests[0].init.headers as Record<string, string>;
  assert.equal(headers["content-type"], "application/json");
  assert.equal(headers["x-hub-internal-token"], "test-internal-token");
  const body = JSON.parse(String(requests[0].init.body));
  assert.equal(body.events.length, 2);
  const [first, second] = body.events;
  assert.equal(first.eventId, "evt-a");
  assert.equal(first.providerName, "provider-a");
  assert.equal(first.promptTokens, 3);
  assert.equal(first.cacheCreationTokens, null);
  assert.equal(first.cacheReadTokens, null);
  assert.equal(first.completionTokens, 4);
  assert.equal(first.costMicros, 3);
  assert.equal(first.cacheCreationPricePerM, null);
  assert.equal(first.cacheReadPricePerM, null);
  assert.equal(first.currency, "USD");
  assert.equal(second.eventId, "evt-b");
  assert.equal(second.status, "error");
  assert.equal(second.error, "upstream_http_500");
  assert.equal(second.stream, false);
  assert.equal(second.targetId, 2);
  assert.equal(second.promptTokens, 0);
  assert.equal(second.cacheCreationTokens, null);
  assert.equal(second.cacheReadTokens, null);
  assert.equal(second.completionTokens, 0);
  assert.equal(second.costMicros, 0);
  assert.equal(second.cacheCreationPricePerM, null);
  assert.equal(second.cacheReadPricePerM, null);
  assert.equal(second.totalTokens, 0);
  assert.equal(second.accountId, null);
  assert.equal(second.modelAlias, null);
  assert.equal(second.currency, null);
  assert.equal(second.httpStatus, null);
  assert.match(logs.text(), /batch from read: received=2 valid=2 invalid=0 acked=2/);
});

test("processBatch 缓存 token 与价格归一后经 ingest 传输，成本按分项公式计算并回退输入价格", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const ingest = createIngestTransport({
    url: "http://hub.test/internal/usage/ingest",
    token: "test-internal-token",
    fetchImpl: fakeFetch(
      () =>
        new Response(
          JSON.stringify({ ok: true, accepted: 2, duplicates: 0, invalid: 0, results: [], resultsById: {} }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      requests,
    ),
  });
  const { worker, redis } = setup({}, { ingest });
  const messages: StreamMessage[] = [
    message("1-0", {
      ...BASE_EVENT,
      eventId: "evt-cache",
      promptTokens: 100,
      cacheCreationTokens: 10,
      cacheReadTokens: 60,
      completionTokens: 20,
      totalTokens: 120,
      cacheCreationPricePerM: 0.2,
      cacheReadPricePerM: 0.03,
    }),
    message("2-0", {
      ...BASE_EVENT,
      eventId: "evt-cache-fallback",
      promptTokens: 100,
      cacheCreationTokens: 10,
      cacheReadTokens: 60,
      completionTokens: 20,
      totalTokens: 120,
      cacheCreationPricePerM: null,
      cacheReadPricePerM: null,
    }),
  ];
  const outcome = await worker.processBatch(messages);
  assert.deepEqual(outcome, { received: 2, valid: 2, invalid: 0, acked: 2, delivered: true });
  assert.deepEqual(redis.ackCalls, [["1-0", "2-0"]]);
  assert.equal(requests.length, 1);
  const body = JSON.parse(String(requests[0].init.body));
  const [withCache, withFallback] = body.events;
  assert.equal(withCache.cacheCreationTokens, 10);
  assert.equal(withCache.cacheReadTokens, 60);
  assert.equal(withCache.cacheCreationPricePerM, 0.2);
  assert.equal(withCache.cacheReadPricePerM, 0.03);
  assert.equal(withCache.costMicros, 20);
  assert.equal(withFallback.cacheCreationTokens, 10);
  assert.equal(withFallback.cacheReadTokens, 60);
  assert.equal(withFallback.cacheCreationPricePerM, null);
  assert.equal(withFallback.cacheReadPricePerM, null);
  assert.equal(withFallback.costMicros, 27);
});

test("processBatch 先 500 后 200：失败时不 ACK，重试同一批成功后 ACK", async () => {
  const redis = new FakeRedis();
  const ackCountsAtPost: number[] = [];
  const { transport, calls } = recordingIngest(() => {
    ackCountsAtPost.push(redis.ackCalls.length);
    return { status: calls.length === 1 ? 500 : 200 };
  });
  const { worker, sleeps, logs } = setup({ ingestRetryAttempts: 2, retryBaseDelayMs: 10 }, { redis, ingest: transport });
  const outcome = await worker.processBatch([message("1-0", BASE_EVENT)]);
  assert.equal(calls.length, 2);
  assert.deepEqual(ackCountsAtPost, [0, 0]);
  assert.deepEqual(sleeps, [10]);
  assert.deepEqual(redis.ackCalls, [["1-0"]]);
  assert.deepEqual(outcome, { received: 1, valid: 1, invalid: 0, acked: 1, delivered: true });
  assert.equal(calls[0].length, 1);
  assert.deepEqual(calls[1], calls[0]);
  assert.equal(calls[0][0].costMicros, 22);
  assert.match(logs.text(), /ingest attempt 1\/3 failed: status=500/);
  assert.match(logs.text(), /ingested 1 event\(s\): status=200 attempt=2\/3/);
});

test("processBatch 重试耗尽：指数退避后不 ACK，消息保留 pending", async () => {
  const { transport, calls } = recordingIngest(() => ({ status: 503 }));
  const { worker, redis, sleeps, logs } = setup(
    { ingestRetryAttempts: 4, retryBaseDelayMs: 100, maxRetryDelayMs: 5000 },
    { ingest: transport },
  );
  const outcome = await worker.processBatch([message("1-0", BASE_EVENT)]);
  assert.equal(calls.length, 5);
  assert.deepEqual(sleeps, [100, 200, 400, 800]);
  assert.deepEqual(redis.ackCalls, []);
  assert.deepEqual(outcome, { received: 1, valid: 1, invalid: 0, acked: 0, delivered: false });
  assert.match(logs.text(), /leaving 1 message\(s\) pending/);
});

test("processBatch 网络错误同样重试，成功后 ACK", async () => {
  const redis = new FakeRedis();
  const { transport, calls } = recordingIngest((_events, call) => {
    if (call <= 2) throw new Error("fetch failed");
    return { status: 200 };
  });
  const { worker, sleeps, logs } = setup({ ingestRetryAttempts: 2, retryBaseDelayMs: 10 }, { redis, ingest: transport });
  const outcome = await worker.processBatch([message("1-0", BASE_EVENT)]);
  assert.equal(calls.length, 3);
  assert.deepEqual(sleeps, [10, 20]);
  assert.deepEqual(redis.ackCalls, [["1-0"]]);
  assert.equal(outcome.delivered, true);
  assert.match(logs.text(), /fetch failed/);
});

test("processBatch 非法消息直接 ACK、不进入 Hub 请求", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const ingest = createIngestTransport({
    url: "http://hub.test/internal/usage/ingest",
    token: "test-internal-token",
    fetchImpl: fakeFetch(
      () => new Response(JSON.stringify({ ok: true, accepted: 1, duplicates: 0, invalid: 0 }), { status: 200 }),
      requests,
    ),
  });
  const { worker, redis, logs } = setup({}, { ingest });
  const messages: StreamMessage[] = [
    { id: "1-0", fields: { event: "{oops" } },
    { id: "2-0", fields: { event: JSON.stringify({ status: "ok" }) } },
    { id: "3-0", fields: { event: JSON.stringify({ eventId: "evt-x", status: "bogus" }) } },
    message("4-0", { ...BASE_EVENT, eventId: "evt-ok" }),
  ];
  const outcome = await worker.processBatch(messages);
  assert.deepEqual(outcome, { received: 4, valid: 1, invalid: 3, acked: 4, delivered: true });
  assert.deepEqual(redis.ackCalls, [["1-0", "2-0", "3-0"], ["4-0"]]);
  assert.equal(requests.length, 1);
  const posted = JSON.parse(String(requests[0].init.body)).events;
  assert.equal(posted.length, 1);
  assert.equal(posted[0].eventId, "evt-ok");
  assert.match(logs.text(), /invalid usage message 1-0: invalid-json/);
  assert.match(logs.text(), /invalid usage message 2-0: missing-event-id/);
  assert.match(logs.text(), /invalid usage message 3-0: invalid-status/);
  assert.equal(logs.text().includes("{oops"), false);
});

test("processBatch 全批非法：不发起 ingest 请求但 ACK 全部消息", async () => {
  const { transport, calls } = recordingIngest(() => ({ status: 200 }));
  const { worker, redis } = setup({}, { ingest: transport });
  const messages: StreamMessage[] = [
    { id: "1-0", fields: { event: "not-json" } },
    { id: "2-0", fields: { event: JSON.stringify({ eventId: "evt-x", status: "nope" }) } },
    { id: "3-0", fields: {} },
  ];
  const outcome = await worker.processBatch(messages);
  assert.equal(calls.length, 0);
  assert.deepEqual(outcome, { received: 3, valid: 0, invalid: 3, acked: 3, delivered: false });
  assert.deepEqual(redis.ackCalls, [["1-0", "2-0", "3-0"]]);
});

test("processBatch 混合批次 ingest 失败：非法消息仍被 ACK，合法消息保留 pending", async () => {
  const { transport, calls } = recordingIngest(() => ({ status: 500 }));
  const { worker, redis, sleeps } = setup(
    { ingestRetryAttempts: 1, retryBaseDelayMs: 10 },
    { ingest: transport },
  );
  const messages: StreamMessage[] = [
    { id: "1-0", fields: { event: "bad-json" } },
    message("2-0", BASE_EVENT),
  ];
  const outcome = await worker.processBatch(messages);
  assert.equal(calls.length, 2);
  assert.deepEqual(sleeps, [10]);
  assert.deepEqual(redis.ackCalls, [["1-0"]]);
  assert.deepEqual(outcome, { received: 2, valid: 1, invalid: 1, acked: 1, delivered: false });
});

test("processBatch 幂等重复结果视为成功并 ACK", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const ingest = createIngestTransport({
    url: "http://hub.test/internal/usage/ingest",
    token: "test-internal-token",
    fetchImpl: fakeFetch(
      () =>
        new Response(
          JSON.stringify({
            ok: true,
            accepted: 0,
            duplicates: 1,
            invalid: 0,
            results: [{ eventId: "evt-dup", status: "duplicate" }],
            resultsById: { "evt-dup": "duplicate" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      requests,
    ),
  });
  const { worker, redis } = setup({}, { ingest });
  const duplicateBatch: StreamMessage[] = [
    message("1-0", { ...BASE_EVENT, eventId: "evt-dup" }),
    message("2-0", { ...BASE_EVENT, eventId: "evt-dup" }),
  ];
  const first = await worker.processBatch(duplicateBatch);
  assert.deepEqual(first, { received: 2, valid: 2, invalid: 0, acked: 2, delivered: true });
  assert.deepEqual(redis.ackCalls, [["1-0", "2-0"]]);
  const firstEvents = JSON.parse(String(requests[0].init.body)).events;
  assert.equal(firstEvents.length, 2);
  assert.equal(firstEvents[0].eventId, "evt-dup");
  assert.equal(firstEvents[1].eventId, "evt-dup");

  const replay = await worker.processBatch([message("3-0", { ...BASE_EVENT, eventId: "evt-dup" })]);
  assert.deepEqual(replay, { received: 1, valid: 1, invalid: 0, acked: 1, delivered: true });
  assert.deepEqual(redis.ackCalls, [["1-0", "2-0"], ["3-0"]]);
  assert.equal(requests.length, 2);
});

test("processBatch 空批次不触发任何操作", async () => {
  const { transport, calls } = recordingIngest(() => ({ status: 200 }));
  const { worker, redis } = setup({}, { ingest: transport });
  const outcome = await worker.processBatch([]);
  assert.deepEqual(outcome, { received: 0, valid: 0, invalid: 0, acked: 0, delivered: false });
  assert.equal(calls.length, 0);
  assert.deepEqual(redis.ackCalls, []);
  assert.deepEqual(redis.readCalls, []);
});

test("run 主循环：确保消费组、读取新消息、处理后 ACK，stop 后退出", async () => {
  const redis = new FakeRedis();
  const { transport, calls } = recordingIngest(() => ({ status: 200 }));
  const { worker } = setup({}, { redis, ingest: transport });
  redis.readImpl = async (_options, call) => {
    if (call === 1) return [message("1-0", { ...BASE_EVENT, eventId: "evt-a" })];
    if (call === 2) return [message("2-0", { ...BASE_EVENT, eventId: "evt-b" })];
    worker.stop();
    return [];
  };
  await worker.run();
  assert.equal(redis.ensureGroupCalls, 1);
  assert.equal(redis.readCalls.length, 3);
  assert.deepEqual(redis.readCalls[0], { count: 50, blockMs: 400 });
  assert.deepEqual(redis.ackedIds, ["1-0", "2-0"]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].map((event) => event.eventId), ["evt-a"]);
  assert.deepEqual(calls[1].map((event) => event.eventId), ["evt-b"]);
  assert.equal(worker.isStopped, true);
  assert.equal(worker.isProcessing, false);
});

test("run 在 Redis 读取失败后不退出，重新 ensureGroup 并继续消费", async () => {
  const redis = new FakeRedis();
  const { transport } = recordingIngest(() => ({ status: 200 }));
  const { worker, sleeps, logs } = setup({}, { redis, ingest: transport });
  redis.readImpl = async (_options, call) => {
    if (call === 1) throw new Error("ECONNRESET");
    if (call === 2) return [message("1-0", BASE_EVENT)];
    worker.stop();
    return [];
  };
  await worker.run();
  assert.equal(redis.readCalls.length, 3);
  assert.equal(redis.ensureGroupCalls, 2);
  assert.deepEqual(redis.ackedIds, ["1-0"]);
  assert.deepEqual(sleeps, [5]);
  assert.match(logs.text(), /worker loop error: ECONNRESET/);
});

test("run 在 ensureGroup 失败后重试，不崩溃", async () => {
  const redis = new FakeRedis();
  redis.ensureGroupFailures = [new Error("connect ECONNREFUSED")];
  const { worker, sleeps, logs } = setup({}, { redis });
  redis.readImpl = async () => {
    worker.stop();
    return [];
  };
  await worker.run();
  assert.equal(redis.ensureGroupCalls, 2);
  assert.equal(redis.readCalls.length, 1);
  assert.deepEqual(sleeps, [5]);
  assert.match(logs.text(), /ensure consumer group failed: connect ECONNREFUSED/);
});

test("run 通过 XAUTOCLAIM 回收旧 pending 消息并按同样流程入账", async () => {
  const redis = new FakeRedis();
  const { transport, calls } = recordingIngest(() => ({ status: 200 }));
  const { worker } = setup(
    { batchSize: 5, blockMs: 100, claimIdleMs: 2000, claimIntervalMs: 1000 },
    { redis, ingest: transport },
  );
  redis.claimQueue = [
    [
      { id: "9-0", fields: { event: "bad-json" } },
      message("10-0", { ...BASE_EVENT, eventId: "evt-claimed" }),
    ],
  ];
  redis.readImpl = async () => {
    worker.stop();
    return [];
  };
  await worker.run();
  assert.deepEqual(redis.claimCalls, [{ idleMs: 2000, count: 5 }]);
  assert.deepEqual(redis.ackCalls, [["9-0"], ["10-0"]]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0].eventId, "evt-claimed");
  assert.equal(calls[0][0].costMicros, 22);
  assert.deepEqual(redis.order.slice(0, 4), ["ensure", "claim", "ack", "ack"]);
  assert.deepEqual(redis.readCalls, [{ count: 5, blockMs: 100 }]);
});

test("run 按 CLAIM_INTERVAL_MS 周期执行 XAUTOCLAIM", async () => {
  let now = 1000;
  const redis = new FakeRedis();
  const { worker } = setup(
    { claimIdleMs: 2000, claimIntervalMs: 1000, batchSize: 5, blockMs: 100 },
    { redis, now: () => now },
  );
  redis.readImpl = async (_options, call) => {
    if (call === 1) {
      now += 100;
      return [];
    }
    if (call === 2) {
      now += 1000;
      return [];
    }
    worker.stop();
    return [];
  };
  await worker.run();
  assert.equal(redis.claimCalls.length, 2);
  assert.equal(redis.readCalls.length, 3);
  assert.deepEqual(redis.claimCalls[0], { idleMs: 2000, count: 5 });
  assert.deepEqual(redis.claimCalls[1], { idleMs: 2000, count: 5 });
});

test("run 在阻塞读取期间收到 stop 后结束当前读取并退出", async () => {
  const redis = new FakeRedis();
  let markReadStarted!: () => void;
  const readStarted = new Promise<void>((resolve) => {
    markReadStarted = resolve;
  });
  let releaseRead!: () => void;
  const readGate = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  redis.readImpl = async () => {
    markReadStarted();
    await readGate;
    return [];
  };
  const { worker } = setup({}, { redis });
  const runPromise = worker.run();
  await readStarted;
  assert.equal(worker.isProcessing, false);
  assert.equal(worker.isStopped, false);
  worker.stop();
  releaseRead();
  await runPromise;
  assert.equal(redis.readCalls.length, 1);
  assert.equal(worker.isStopped, true);
  assert.deepEqual(redis.ackCalls, []);
});

test("run 在 ingest 进行中收到 stop 时完成当前批处理再退出", async () => {
  const redis = new FakeRedis();
  let markPostStarted!: () => void;
  const postStarted = new Promise<void>((resolve) => {
    markPostStarted = resolve;
  });
  let releasePost!: () => void;
  const postGate = new Promise<void>((resolve) => {
    releasePost = resolve;
  });
  const ingest: IngestTransport = {
    async post() {
      markPostStarted();
      await postGate;
      return { status: 200 };
    },
  };
  redis.readImpl = async () => [message("1-0", BASE_EVENT)];
  const { worker } = setup({}, { redis, ingest });
  const runPromise = worker.run();
  await postStarted;
  assert.equal(worker.isProcessing, true);
  worker.stop();
  releasePost();
  await runPromise;
  assert.deepEqual(redis.ackCalls, [["1-0"]]);
  assert.equal(redis.readCalls.length, 1);
  assert.equal(worker.isStopped, true);
});

test("run 在入账成功后 ACK 失败时不崩溃，保留 pending 并重新确保消费组", async () => {
  const redis = new FakeRedis();
  redis.ackFailures = [new Error("socket closed")];
  const { transport, calls } = recordingIngest(() => ({ status: 200 }));
  const { worker, sleeps, logs } = setup(
    { ingestRetryAttempts: 0 },
    { redis, ingest: transport },
  );
  redis.readImpl = async (_options, call) => {
    if (call === 1) return [message("1-0", BASE_EVENT)];
    worker.stop();
    return [];
  };
  await worker.run();
  assert.equal(calls.length, 1);
  assert.deepEqual(redis.ackCalls, []);
  assert.equal(redis.ensureGroupCalls, 2);
  assert.equal(redis.readCalls.length, 2);
  assert.ok(sleeps.includes(5));
  assert.match(logs.text(), /worker loop error: socket closed/);
});

test("processBatch 透传 pricePeriod 并按事件携带的高峰有效价格计算成本", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const ingest = createIngestTransport({
    url: "http://hub.test/internal/usage/ingest",
    token: "test-internal-token",
    fetchImpl: fakeFetch(
      () =>
        new Response(
          JSON.stringify({ ok: true, accepted: 1, duplicates: 0, invalid: 0, results: [], resultsById: {} }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      requests,
    ),
  });
  const { worker, redis } = setup({}, { ingest });
  const outcome = await worker.processBatch([
    message("1-0", {
      ...BASE_EVENT,
      eventId: "evt-peak",
      promptTokens: 100,
      cacheCreationTokens: 10,
      cacheReadTokens: 60,
      completionTokens: 20,
      totalTokens: 120,
      inputPricePerM: 2,
      outputPricePerM: 8,
      cacheCreationPricePerM: null,
      cacheReadPricePerM: 0.04,
      pricePeriod: "peak",
    }),
  ]);
  assert.deepEqual(outcome, { received: 1, valid: 1, invalid: 0, acked: 1, delivered: true });
  assert.deepEqual(redis.ackCalls, [["1-0"]]);
  assert.equal(requests.length, 1);
  const body = JSON.parse(String(requests[0].init.body));
  const [event] = body.events;
  assert.equal(event.pricePeriod, "peak");
  assert.equal(event.inputPricePerM, 2);
  assert.equal(event.outputPricePerM, 8);
  assert.equal(event.cacheCreationPricePerM, null);
  assert.equal(event.cacheReadPricePerM, 0.04);
  assert.equal(event.costMicros, 242);
});
