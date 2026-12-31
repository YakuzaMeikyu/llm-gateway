import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ackDecision,
  computeCostMicros,
  isSuccessStatus,
  normalizeEvent,
  normalizeFields,
  parseEnvelope,
  type NormalizedUsageEvent,
} from "../src/normalize.js";

const NOW = 1766499999999;

const FULL_EVENT = {
  eventId: "0f8c9b1e-8d9a-4c5e-9b0a-2f1d3c4b5a69",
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
  cacheCreationTokens: 2,
  cacheReadTokens: 4,
  completionTokens: 34,
  totalTokens: 46,
  inputPricePerM: 0.15,
  outputPricePerM: 0.6,
  cacheCreationPricePerM: 0.2,
  cacheReadPricePerM: 0.03,
  pricePeriod: "off_peak",
  currency: "USD",
  priceVersion: "v1",
  durationMs: 1234,
  ttftMs: 120,
  error: null,
  endpoint: "/v1/chat/completions",
  stream: true,
};

const EVENT_FIELDS = [
  "eventId",
  "ts",
  "accountId",
  "modelAlias",
  "providerName",
  "upstreamModel",
  "targetId",
  "routingBucket",
  "status",
  "httpStatus",
  "promptTokens",
  "cacheCreationTokens",
  "cacheReadTokens",
  "completionTokens",
  "totalTokens",
  "inputPricePerM",
  "outputPricePerM",
  "cacheCreationPricePerM",
  "cacheReadPricePerM",
  "pricePeriod",
  "currency",
  "priceVersion",
  "durationMs",
  "ttftMs",
  "error",
  "endpoint",
  "stream",
  "costMicros",
].sort();

function normalizeOk(raw: Record<string, unknown>, now = NOW): NormalizedUsageEvent {
  const result = normalizeEvent(raw, now);
  assert.equal(result.ok, true, result.ok ? "" : `unexpected rejection: ${result.reason}`);
  if (!result.ok) throw new Error("unreachable");
  return result.event;
}

test("完整事件按契约归一化并计算 costMicros", () => {
  const event = normalizeOk(FULL_EVENT);
  assert.equal(event.eventId, FULL_EVENT.eventId);
  assert.equal(event.ts, 1766490000000);
  assert.equal(event.accountId, "u0001");
  assert.equal(event.modelAlias, "default");
  assert.equal(event.providerName, "provider-a");
  assert.equal(event.upstreamModel, "model-a-1");
  assert.equal(event.targetId, 1);
  assert.equal(event.routingBucket, 37);
  assert.equal(event.status, "ok");
  assert.equal(event.httpStatus, 200);
  assert.equal(event.promptTokens, 12);
  assert.equal(event.cacheCreationTokens, 2);
  assert.equal(event.cacheReadTokens, 4);
  assert.equal(event.completionTokens, 34);
  assert.equal(event.totalTokens, 46);
  assert.equal(event.inputPricePerM, 0.15);
  assert.equal(event.outputPricePerM, 0.6);
  assert.equal(event.cacheCreationPricePerM, 0.2);
  assert.equal(event.cacheReadPricePerM, 0.03);
  assert.equal(event.pricePeriod, "off_peak");
  assert.equal(event.currency, "USD");
  assert.equal(event.priceVersion, "v1");
  assert.equal(event.durationMs, 1234);
  assert.equal(event.ttftMs, 120);
  assert.equal(event.error, null);
  assert.equal(event.endpoint, "/v1/chat/completions");
  assert.equal(event.stream, true);
  assert.equal(event.costMicros, 22);
  assert.deepEqual(Object.keys(event).sort(), EVENT_FIELDS);
});

test("pricePeriod 仅保留去空白后的 peak/off_peak，其余记 null 且不影响成本", () => {
  for (const value of ["peak", "off_peak", "  peak  ", " off_peak "]) {
    const event = normalizeOk({ ...FULL_EVENT, pricePeriod: value });
    assert.equal(event.pricePeriod, value.trim(), `pricePeriod=${value}`);
    assert.equal(event.costMicros, 22);
  }
  for (const value of [
    undefined,
    null,
    "",
    "   ",
    "PEAK",
    "Off_Peak",
    "offpeak",
    "off-peak",
    "peak_off_peak",
    1,
    true,
    [],
    {},
  ]) {
    const event = normalizeOk({ ...FULL_EVENT, pricePeriod: value });
    assert.equal(event.pricePeriod, null, `pricePeriod=${String(value)} 应为 null`);
    assert.equal(event.costMicros, 22);
  }
  const { pricePeriod: _omitted, ...withoutPeriod } = FULL_EVENT;
  assert.equal(normalizeOk(withoutPeriod).pricePeriod, null);
});

test("高峰价格事件按事件携带的有效价格计算成本，worker 不重新判定时段", () => {
  const peakBase = {
    ...FULL_EVENT,
    eventId: "evt-peak-priced",
    pricePeriod: "peak",
    promptTokens: 100,
    cacheCreationTokens: 10,
    cacheReadTokens: 60,
    completionTokens: 20,
    totalTokens: 120,
    inputPricePerM: 2,
    outputPricePerM: 8,
    cacheCreationPricePerM: null,
    cacheReadPricePerM: 0.04,
  };
  const peak = normalizeOk(peakBase);
  assert.equal(peak.pricePeriod, "peak");
  assert.equal(peak.inputPricePerM, 2);
  assert.equal(peak.outputPricePerM, 8);
  assert.equal(peak.cacheCreationPricePerM, null);
  assert.equal(peak.cacheReadPricePerM, 0.04);
  assert.equal(peak.costMicros, 242);
  const offPeak = normalizeOk({
    ...peakBase,
    eventId: "evt-off-peak-priced",
    pricePeriod: "off_peak",
    inputPricePerM: 1,
    outputPricePerM: 4,
    cacheReadPricePerM: 0.02,
  });
  assert.equal(offPeak.pricePeriod, "off_peak");
  assert.equal(offPeak.costMicros, 121);
});

test("输出事件不包含契约外字段，原始 secret 不会泄漏", () => {
  const event = normalizeOk({
    ...FULL_EVENT,
    apiKey: "dummy-api-key",
    authorization: "Bearer dummy-agent-token",
    prompt_tokens: 1,
  });
  assert.deepEqual(Object.keys(event).sort(), EVENT_FIELDS);
  const serialized = JSON.stringify(event);
  assert.equal(serialized.includes("dummy-api-key"), false);
  assert.equal(serialized.includes("Bearer dummy-agent-token"), false);
});

test("eventId 缺失、空白或非字符串均为非法消息", () => {
  for (const raw of [
    { status: "ok" },
    { eventId: "", status: "ok" },
    { eventId: "   ", status: "ok" },
    { eventId: 123, status: "ok" },
    { eventId: null, status: "ok" },
    { eventId: ["evt-1"], status: "ok" },
  ]) {
    const result = normalizeEvent(raw as Record<string, unknown>, NOW);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "missing-event-id");
  }
});

test("eventId 去空白后输出", () => {
  const event = normalizeOk({ ...FULL_EVENT, eventId: "  evt-1  " });
  assert.equal(event.eventId, "evt-1");
});

test("status 必须是 ok/error/cancelled", () => {
  for (const status of ["ok", "error", "cancelled"]) {
    assert.equal(normalizeOk({ ...FULL_EVENT, status }).status, status);
  }
  for (const status of [undefined, null, "", "OK", " ok ", "success", "denied", 200, true]) {
    const result = normalizeEvent({ ...FULL_EVENT, status }, NOW);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "invalid-status");
  }
});

test("ts 缺失或非法时回退到当前时间，合法正数保留", () => {
  for (const ts of [undefined, null, 0, -1, -0.5, "1766490000000", NaN, Infinity, -Infinity]) {
    const event = normalizeOk({ ...FULL_EVENT, ts }, NOW);
    assert.equal(event.ts, NOW, `ts=${String(ts)} 应回退`);
  }
  assert.equal(normalizeOk({ ...FULL_EVENT, ts: 1766490000000 }).ts, 1766490000000);
  assert.equal(normalizeOk({ ...FULL_EVENT, ts: 1234.5 }).ts, 1234.5);
  assert.equal(normalizeOk({ ...FULL_EVENT, ts: 1 }).ts, 1);
});

test("整数字段仅保留非负整数，缺失或非法记 null 而非 0", () => {
  const integerFields = [
    "targetId",
    "routingBucket",
    "httpStatus",
    "promptTokens",
    "cacheCreationTokens",
    "cacheReadTokens",
    "completionTokens",
    "totalTokens",
    "durationMs",
    "ttftMs",
  ];
  for (const field of integerFields) {
    for (const value of [undefined, null, -1, 1.5, "12", true, [], {}, NaN, Infinity]) {
      const event = normalizeOk({ ...FULL_EVENT, [field]: value });
      assert.equal(event[field as keyof NormalizedUsageEvent], null, `${field}=${String(value)} 应为 null`);
    }
    const zero = normalizeOk({ ...FULL_EVENT, [field]: 0 });
    assert.equal(zero[field as keyof NormalizedUsageEvent], 0, `${field}=0 应保留`);
    const positive = normalizeOk({ ...FULL_EVENT, [field]: 7 });
    assert.equal(positive[field as keyof NormalizedUsageEvent], 7, `${field}=7 应保留`);
  }
});

test("价格字段仅保留非负有限数字", () => {
  for (const field of ["inputPricePerM", "outputPricePerM", "cacheCreationPricePerM", "cacheReadPricePerM"]) {
    for (const value of [undefined, null, -0.01, "0.15", true, NaN, Infinity, -Infinity, [], {}]) {
      const event = normalizeOk({ ...FULL_EVENT, [field]: value });
      assert.equal(event[field as keyof NormalizedUsageEvent], null, `${field}=${String(value)} 应为 null`);
    }
    const zero = normalizeOk({ ...FULL_EVENT, [field]: 0 });
    assert.equal(zero[field as keyof NormalizedUsageEvent], 0, `${field}=0 应保留`);
    const positive = normalizeOk({ ...FULL_EVENT, [field]: 0.15 });
    assert.equal(positive[field as keyof NormalizedUsageEvent], 0.15, `${field}=0.15 应保留`);
  }
});

test("字符串字段去空白，空串或非字符串记 null", () => {
  const stringFields = [
    "accountId",
    "modelAlias",
    "providerName",
    "upstreamModel",
    "currency",
    "priceVersion",
    "error",
    "endpoint",
  ];
  for (const field of stringFields) {
    const trimmed = normalizeOk({ ...FULL_EVENT, [field]: "  value-1  " });
    assert.equal(trimmed[field as keyof NormalizedUsageEvent], "value-1", `${field} 应去空白`);
    for (const value of ["", "   ", 42, true, null, undefined, [], {}]) {
      const event = normalizeOk({ ...FULL_EVENT, [field]: value });
      assert.equal(event[field as keyof NormalizedUsageEvent], null, `${field}=${String(value)} 应为 null`);
    }
  }
});

test("stream 仅接受布尔值否则 null", () => {
  assert.equal(normalizeOk({ ...FULL_EVENT, stream: true }).stream, true);
  assert.equal(normalizeOk({ ...FULL_EVENT, stream: false }).stream, false);
  for (const value of [undefined, null, "true", "false", 1, 0, "1", []]) {
    assert.equal(normalizeOk({ ...FULL_EVENT, stream: value }).stream, null, `stream=${String(value)} 应为 null`);
  }
});

test("costMicros 四要素齐全才计算，缺一记 null", () => {
  const event = normalizeOk(FULL_EVENT);
  assert.equal(event.costMicros, 22);

  for (const field of ["promptTokens", "completionTokens", "inputPricePerM", "outputPricePerM"]) {
    const missing = normalizeOk({ ...FULL_EVENT, [field]: null });
    assert.equal(missing.costMicros, null, `${field} 缺失时 costMicros 应为 null`);
  }
  for (const field of ["promptTokens", "completionTokens", "inputPricePerM", "outputPricePerM"]) {
    const invalid = normalizeOk({ ...FULL_EVENT, [field]: -1 });
    assert.equal(invalid[field as keyof NormalizedUsageEvent], null);
    assert.equal(invalid.costMicros, null, `${field} 非法时 costMicros 应为 null`);
  }

  const zeroTokens = normalizeOk({
    ...FULL_EVENT,
    promptTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    completionTokens: 0,
    inputPricePerM: 0.15,
    outputPricePerM: 0.6,
  });
  assert.equal(zeroTokens.costMicros, 0);

  const zeroPrices = normalizeOk({
    ...FULL_EVENT,
    promptTokens: 12,
    cacheCreationTokens: 2,
    cacheReadTokens: 4,
    completionTokens: 34,
    inputPricePerM: 0,
    outputPricePerM: 0,
    cacheCreationPricePerM: 0,
    cacheReadPricePerM: 0,
  });
  assert.equal(zeroPrices.costMicros, 0);

  const zeroTokensZeroPrices = normalizeOk({
    ...FULL_EVENT,
    promptTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    completionTokens: 0,
    inputPricePerM: 0,
    outputPricePerM: 0,
    cacheCreationPricePerM: 0,
    cacheReadPricePerM: 0,
  });
  assert.equal(zeroTokensZeroPrices.costMicros, 0);
});

test("缓存 token 与缓存价格按第 8 节公式计费，缺失缓存价格回退输入价格", () => {
  const base = {
    ...FULL_EVENT,
    promptTokens: 100,
    cacheCreationTokens: 10,
    cacheReadTokens: 60,
    completionTokens: 20,
    totalTokens: 120,
    inputPricePerM: 0.15,
    outputPricePerM: 0.6,
    cacheCreationPricePerM: 0.2,
    cacheReadPricePerM: 0.03,
  };
  assert.equal(normalizeOk(base).costMicros, 20);
  assert.equal(
    normalizeOk({ ...base, cacheCreationPricePerM: null, cacheReadPricePerM: null }).costMicros,
    27,
  );
  assert.equal(normalizeOk({ ...base, cacheCreationPricePerM: null }).costMicros, 20);
  assert.equal(normalizeOk({ ...base, cacheReadPricePerM: null }).costMicros, 28);
  assert.equal(normalizeOk({ ...base, cacheCreationPricePerM: 0, cacheReadPricePerM: 0 }).costMicros, 17);
  assert.equal(
    normalizeOk({ ...base, cacheCreationTokens: null, cacheReadTokens: null }).costMicros,
    27,
  );
  assert.equal(
    normalizeOk({
      ...base,
      cacheCreationTokens: null,
      cacheReadTokens: null,
      cacheCreationPricePerM: null,
      cacheReadPricePerM: null,
    }).costMicros,
    27,
  );
  assert.equal(normalizeOk({ ...base, cacheCreationTokens: 150, cacheReadTokens: 150 }).costMicros, 47);
  const missingCache = normalizeOk({
    ...base,
    cacheCreationTokens: undefined,
    cacheReadTokens: undefined,
    cacheCreationPricePerM: undefined,
    cacheReadPricePerM: undefined,
  });
  assert.equal(missingCache.cacheCreationTokens, null);
  assert.equal(missingCache.cacheReadTokens, null);
  assert.equal(missingCache.cacheCreationPricePerM, null);
  assert.equal(missingCache.cacheReadPricePerM, null);
  assert.equal(missingCache.costMicros, 27);
});

test("未识别的缓存字段保持 null，不参与成本计算", () => {
  const event = normalizeOk({
    ...FULL_EVENT,
    cacheCreationTokens: undefined,
    cacheReadTokens: undefined,
    cacheCreationPricePerM: undefined,
    cacheReadPricePerM: undefined,
    cache_creation_input_tokens: 10,
    cache_read_input_tokens: 60,
    prompt_cache_hit_tokens: 30,
    cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 5 },
    cache_creation_price_per_m: 0.2,
    cache_read_price_per_m: 0.03,
  });
  assert.equal(event.cacheCreationTokens, null);
  assert.equal(event.cacheReadTokens, null);
  assert.equal(event.cacheCreationPricePerM, null);
  assert.equal(event.cacheReadPricePerM, null);
  assert.equal(event.costMicros, 22);
});

test("computeCostMicros 精确按契约公式并四舍五入", () => {
  assert.equal(computeCostMicros(12, 34, 0.15, 0.6), 22);
  assert.equal(computeCostMicros(10, 20, 0.15, 0.6), 14);
  assert.equal(computeCostMicros(10, 20, 0.2, 0.8), 18);
  assert.equal(computeCostMicros(1, 0, 0.5, 0.5), 1);
  assert.equal(computeCostMicros(5, 0, 0.1, 0), 1);
  assert.equal(computeCostMicros(3, 0, 0.5, 0), 2);
  assert.equal(computeCostMicros(0, 0, 0.15, 0.6), 0);
  assert.equal(computeCostMicros(0, 0, 0, 0), 0);
  assert.equal(computeCostMicros(1000000, 1000000, 0.15, 0.6), 750000);
  assert.equal(computeCostMicros(100, 20, 0.15, 0.6, 10, 60, 0.2, 0.03), 20);
  assert.equal(computeCostMicros(100, 20, 0.15, 0.6, 10, 60, null, null), 27);
  assert.equal(computeCostMicros(100, 20, 0.15, 0.6, 10, 60, 0, 0), 17);
  assert.equal(computeCostMicros(100, 20, 0.15, 0.6, 10, 60, 0.2, null), 28);
  assert.equal(computeCostMicros(100, 20, 0.15, 0.6, 10, 60, null, 0.03), 20);
  assert.equal(computeCostMicros(100, 20, 0.15, 0.6, null, null, 0.2, 0.03), 27);
  assert.equal(computeCostMicros(100, 20, 0.15, 0.6, 150, 150, 0.2, 0.03), 47);
  assert.equal(computeCostMicros(100, 20, 0.15, 0.6, null, null, null, null), 27);
  assert.equal(computeCostMicros(100, 20, null, 0.6, 10, 60, 0.2, 0.03), null);
  assert.equal(computeCostMicros(100, 20, 0.15, null, 10, 60, 0.2, 0.03), null);
  assert.equal(computeCostMicros(12, 34, null, 0.6), null);
  assert.equal(computeCostMicros(12, 34, 0.15, null), null);
  assert.equal(computeCostMicros(12, null, 0.15, 0.6), null);
  assert.equal(computeCostMicros(null, 34, 0.15, 0.6), null);
  assert.equal(computeCostMicros(null, null, null, null), null);
  assert.equal(computeCostMicros(undefined, 34, 0.15, 0.6), null);
});

test("parseEnvelope 支持 event/data/payload 单字段 JSON", () => {
  const raw = { ...FULL_EVENT };
  for (const key of ["event", "data", "payload"]) {
    const parsed = parseEnvelope({ [key]: JSON.stringify(raw) });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) continue;
    assert.deepEqual(parsed.fields, raw);
    const normalized = normalizeFields({ [key]: JSON.stringify(raw) }, NOW);
    assert.equal(normalized.ok, true);
    if (normalized.ok) {
      assert.equal(normalized.event.eventId, raw.eventId);
      assert.equal(normalized.event.costMicros, 22);
    }
  }
});

test("parseEnvelope 优先 event，其次 data，再次 payload", () => {
  const first = { eventId: "evt-event", status: "ok" };
  const second = { eventId: "evt-data", status: "ok" };
  const third = { eventId: "evt-payload", status: "ok" };
  const both = parseEnvelope({
    event: JSON.stringify(first),
    data: JSON.stringify(second),
    payload: JSON.stringify(third),
  });
  assert.equal(both.ok, true);
  if (both.ok) assert.deepEqual(both.fields, first);

  const dataOnly = parseEnvelope({ data: JSON.stringify(second), payload: JSON.stringify(third) });
  assert.equal(dataOnly.ok, true);
  if (dataOnly.ok) assert.deepEqual(dataOnly.fields, second);
});

test("parseEnvelope 坏 JSON 与非对象载荷被拒绝", () => {
  for (const value of ["{not-json", "", "   ", "{"]) {
    const parsed = parseEnvelope({ event: value });
    assert.equal(parsed.ok, false);
    if (!parsed.ok) assert.equal(parsed.reason, "invalid-json");
  }
  for (const value of ["123", "\"text\"", "null", "true", "[1,2,3]"]) {
    const parsed = parseEnvelope({ event: value });
    assert.equal(parsed.ok, false);
    if (!parsed.ok) assert.equal(parsed.reason, "invalid-payload");
  }
  for (const value of [null, 123, true, [], {}]) {
    const parsed = parseEnvelope({ event: value as unknown });
    assert.equal(parsed.ok, false);
    if (!parsed.ok) assert.equal(parsed.reason, "invalid-envelope");
  }
});

test("parseEnvelope 支持直接字段键值映射并转换 Redis 字符串", () => {
  const parsed = parseEnvelope({
    eventId: "evt-direct",
    status: "ok",
    ts: "1766490000000",
    accountId: " u0001 ",
    modelAlias: "default",
    providerName: "provider-a",
    upstreamModel: "model-a-1",
    targetId: "1",
    routingBucket: "37",
    httpStatus: "200",
    promptTokens: "12",
    cacheCreationTokens: "2",
    cacheReadTokens: "4",
    completionTokens: "34",
    totalTokens: "46",
    inputPricePerM: "0.15",
    outputPricePerM: "0.6",
    cacheCreationPricePerM: "0.2",
    cacheReadPricePerM: "0.03",
    currency: "USD",
    priceVersion: "v1",
    durationMs: "1234",
    ttftMs: "120",
    error: "",
    endpoint: "/v1/chat/completions",
    stream: "true",
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const normalized = normalizeFields(parsed.fields, NOW);
  assert.equal(normalized.ok, true);
  if (!normalized.ok) return;
  const event = normalized.event;
  assert.equal(event.ts, 1766490000000);
  assert.equal(event.accountId, "u0001");
  assert.equal(event.targetId, 1);
  assert.equal(event.promptTokens, 12);
  assert.equal(event.cacheCreationTokens, 2);
  assert.equal(event.cacheReadTokens, 4);
  assert.equal(event.completionTokens, 34);
  assert.equal(event.inputPricePerM, 0.15);
  assert.equal(event.outputPricePerM, 0.6);
  assert.equal(event.cacheCreationPricePerM, 0.2);
  assert.equal(event.cacheReadPricePerM, 0.03);
  assert.equal(event.stream, true);
  assert.equal(event.error, null);
  assert.equal(event.costMicros, 22);
});

test("直接字段映射中非法数字与布尔字符串保持非法并归一为 null", () => {
  const event = normalizeOk({
    ...FULL_EVENT,
    promptTokens: "abc",
    completionTokens: "12.5",
    cacheCreationTokens: "7.5",
    cacheReadTokens: "-2",
    targetId: "-1",
    ts: "not-a-number",
    inputPricePerM: "NaN",
    cacheCreationPricePerM: "-0.2",
    cacheReadPricePerM: "NaN",
    stream: "maybe",
  });
  assert.equal(event.promptTokens, null);
  assert.equal(event.completionTokens, null);
  assert.equal(event.cacheCreationTokens, null);
  assert.equal(event.cacheReadTokens, null);
  assert.equal(event.targetId, null);
  assert.equal(event.ts, NOW);
  assert.equal(event.inputPricePerM, null);
  assert.equal(event.cacheCreationPricePerM, null);
  assert.equal(event.cacheReadPricePerM, null);
  assert.equal(event.costMicros, null);
  assert.equal(event.stream, null);

  const normalized = normalizeFields(
    {
      eventId: "evt-direct-bad",
      status: "ok",
      promptTokens: "abc",
      inputPricePerM: "",
      stream: "false",
      ts: "0",
    },
    NOW,
  );
  assert.equal(normalized.ok, true);
  if (!normalized.ok) return;
  assert.equal(normalized.event.promptTokens, null);
  assert.equal(normalized.event.inputPricePerM, null);
  assert.equal(normalized.event.stream, false);
  assert.equal(normalized.event.ts, NOW);
});

test("空字段映射与缺失 eventId 的直接映射为非法消息", () => {
  const empty = parseEnvelope({});
  assert.equal(empty.ok, true);
  const result = normalizeFields({}, NOW);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, "missing-event-id");

  const noId = normalizeFields({ status: "ok", promptTokens: "12" }, NOW);
  assert.equal(noId.ok, false);
  if (!noId.ok) assert.equal(noId.reason, "missing-event-id");
});

test("normalizeFields 透传包络错误原因", () => {
  const badJson = normalizeFields({ event: "{oops" }, NOW);
  assert.equal(badJson.ok, false);
  if (!badJson.ok) assert.equal(badJson.reason, "invalid-json");

  const badPayload = normalizeFields({ event: "[]" }, NOW);
  assert.equal(badPayload.ok, false);
  if (!badPayload.ok) assert.equal(badPayload.reason, "invalid-payload");

  const badStatus = normalizeFields(
    { event: JSON.stringify({ eventId: "evt-1", status: "weird" }) },
    NOW,
  );
  assert.equal(badStatus.ok, false);
  if (!badStatus.ok) assert.equal(badStatus.reason, "invalid-status");
});

test("归一化事件字段与顺序与 contracts/usage.json 契约一致", () => {
  const contract = JSON.parse(
    readFileSync(new URL("../../contracts/usage.json", import.meta.url), "utf8"),
  ) as { event: { fields: Array<{ name: string }> } };
  const contractFields = contract.event.fields.map((field) => field.name);
  const event = normalizeOk(FULL_EVENT);
  assert.deepEqual(Object.keys(event), contractFields);
});

test("ackDecision 与 isSuccessStatus 仅把 2xx 视为成功", () => {
  for (const status of [200, 201, 202, 204, 299]) {
    assert.equal(isSuccessStatus(status), true);
    assert.deepEqual(ackDecision(status), { ack: true, retry: false });
  }
  for (const status of [0, 100, 199, 300, 301, 400, 401, 404, 409, 429, 499, 500, 502, 503, 599, -1, NaN, Infinity]) {
    assert.equal(isSuccessStatus(status), false);
    assert.deepEqual(ackDecision(status), { ack: false, retry: true });
  }
  for (const status of [null, undefined]) {
    assert.equal(isSuccessStatus(status), false);
    assert.deepEqual(ackDecision(status), { ack: false, retry: true });
  }
});
