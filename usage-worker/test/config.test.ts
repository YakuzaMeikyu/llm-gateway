import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, loadConfig } from "../src/config.js";

test("loadConfig 无环境变量时使用契约默认值", () => {
  const config = loadConfig({});
  assert.deepEqual(config, {
    redisUrl: "redis://redis:6379",
    stream: "wechat:llm:usage:events",
    group: "usage-compute",
    consumer: "usage-worker-1",
    hubIngestUrl: "http://adapter:8080/internal/usage/ingest",
    hubInternalToken: "",
    batchSize: 50,
    blockMs: 5000,
    claimIdleMs: 60000,
    claimIntervalMs: 30000,
    ingestRetryAttempts: 5,
  });
  assert.equal(DEFAULTS.batchSize, 50);
});

test("loadConfig 解析全部覆盖环境变量", () => {
  const config = loadConfig({
    REDIS_URL: "redis://:pass@redis:6380/2",
    USAGE_STREAM: "custom:stream",
    USAGE_GROUP: "custom-group",
    USAGE_CONSUMER: "verify-worker",
    HUB_INGEST_URL: "http://host.docker.internal:18848/internal/usage/ingest",
    HUB_INTERNAL_TOKEN: "test-internal-token",
    BATCH_SIZE: "7",
    BLOCK_MS: "400",
    CLAIM_IDLE_MS: "2000",
    CLAIM_INTERVAL_MS: "1000",
    INGEST_RETRY_ATTEMPTS: "2",
  });
  assert.deepEqual(config, {
    redisUrl: "redis://:pass@redis:6380/2",
    stream: "custom:stream",
    group: "custom-group",
    consumer: "verify-worker",
    hubIngestUrl: "http://host.docker.internal:18848/internal/usage/ingest",
    hubInternalToken: "test-internal-token",
    batchSize: 7,
    blockMs: 400,
    claimIdleMs: 2000,
    claimIntervalMs: 1000,
    ingestRetryAttempts: 2,
  });
});

test("loadConfig 对非法或空白数值回退默认值", () => {
  const config = loadConfig({
    REDIS_URL: "   ",
    USAGE_STREAM: "",
    USAGE_GROUP: "  ",
    USAGE_CONSUMER: "",
    HUB_INGEST_URL: "  ",
    BATCH_SIZE: "0",
    BLOCK_MS: "-1",
    CLAIM_IDLE_MS: "abc",
    CLAIM_INTERVAL_MS: "1.5",
    INGEST_RETRY_ATTEMPTS: "NaN",
  });
  assert.equal(config.redisUrl, DEFAULTS.redisUrl);
  assert.equal(config.stream, DEFAULTS.stream);
  assert.equal(config.group, DEFAULTS.group);
  assert.equal(config.consumer, DEFAULTS.consumer);
  assert.equal(config.hubIngestUrl, DEFAULTS.hubIngestUrl);
  assert.equal(config.batchSize, 50);
  assert.equal(config.blockMs, 5000);
  assert.equal(config.claimIdleMs, 60000);
  assert.equal(config.claimIntervalMs, 30000);
  assert.equal(config.ingestRetryAttempts, 5);
});

test("loadConfig 允许重试次数为 0 与去空白的数值", () => {
  const config = loadConfig({
    BATCH_SIZE: " 3 ",
    BLOCK_MS: " 250 ",
    CLAIM_IDLE_MS: "0",
    CLAIM_INTERVAL_MS: "0",
    INGEST_RETRY_ATTEMPTS: "0",
  });
  assert.equal(config.batchSize, 3);
  assert.equal(config.blockMs, 250);
  assert.equal(config.claimIdleMs, 0);
  assert.equal(config.claimIntervalMs, 0);
  assert.equal(config.ingestRetryAttempts, 0);
});

test("loadConfig 保留 HUB_INTERNAL_TOKEN 原值，不写入默认值", () => {
  assert.equal(loadConfig({ HUB_INTERNAL_TOKEN: "test-internal-token" }).hubInternalToken, "test-internal-token");
  assert.equal(loadConfig({ HUB_INTERNAL_TOKEN: "" }).hubInternalToken, "");
});
