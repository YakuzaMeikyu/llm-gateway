import test from "node:test";
import assert from "node:assert/strict";
import { createLogger, describeError, redactSecrets } from "../src/logger.js";

function capturingWriter() {
  const chunks: string[] = [];
  return {
    writer: {
      write(chunk: string): void {
        chunks.push(chunk);
      },
    },
    text: () => chunks.join(""),
  };
}

test("createLogger 输出带前缀与级别，info 到 stdout，warn/error 到 stderr", () => {
  const out = capturingWriter();
  const err = capturingWriter();
  const logger = createLogger({
    prefix: "usage-worker",
    stdout: out.writer,
    stderr: err.writer,
    now: () => new Date("2026-01-02T03:04:05.000Z"),
  });
  logger.info("batch ok");
  logger.warn("batch retry");
  logger.error("batch failed");
  assert.equal(out.text(), "2026-01-02T03:04:05.000Z INFO [usage-worker] batch ok\n");
  assert.equal(
    err.text(),
    "2026-01-02T03:04:05.000Z WARN [usage-worker] batch retry\n" +
      "2026-01-02T03:04:05.000Z ERROR [usage-worker] batch failed\n",
  );
});

test("日志脱敏：不输出内部 token 与 Redis 连接串凭据", () => {
  const out = capturingWriter();
  const err = capturingWriter();
  const token = "test-internal-token";
  const redisUrl = "redis://:super-secret-pass@redis:6379/0";
  const logger = createLogger({
    secrets: [token, redisUrl],
    stdout: out.writer,
    stderr: err.writer,
    now: () => new Date("2026-01-02T03:04:05.000Z"),
  });
  logger.info(`token=${token} redis=${redisUrl}`);
  logger.error(`ingest failed token=${encodeURIComponent(token)} redis=redis://:another-pass@redis:6379`);
  const combined = out.text() + err.text();
  assert.equal(combined.includes(token), false);
  assert.equal(combined.includes(encodeURIComponent(token)), false);
  assert.equal(combined.includes("super-secret-pass"), false);
  assert.equal(combined.includes("another-pass"), false);
  assert.equal(combined.includes("***"), true);
  assert.equal(combined.includes("redis://***@redis:6379"), true);
});

test("redactSecrets 处理空密钥与普通文本", () => {
  assert.equal(redactSecrets("plain message", []), "plain message");
  assert.equal(redactSecrets("plain message", [""]), "plain message");
  assert.equal(redactSecrets("a test-token b", ["test-token"]), "a *** b");
  assert.equal(redactSecrets("connect redis://user:pass@host:6379", []), "connect redis://***@host:6379");
});

test("describeError 从 Error、字符串与其他值提取安全描述", () => {
  assert.equal(describeError(new Error("boom")), "boom");
  assert.equal(describeError("boom"), "boom");
  assert.equal(describeError(42), "unknown error");
  assert.equal(describeError(null), "unknown error");
  const empty = new Error("");
  assert.equal(describeError(empty), "Error");
});
