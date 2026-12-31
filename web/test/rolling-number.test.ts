import test from "node:test";
import assert from "node:assert/strict";
import { ROLL_DURATION_MS, rollingSteps, rollingTokens } from "../src/rolling-number.ts";

test("rollingSteps 始终按向上滚动计算 0 到 9 的步数", () => {
  assert.equal(rollingSteps(6, 8), 2);
  assert.equal(rollingSteps(8, 6), 8);
  assert.equal(rollingSteps(9, 0), 1);
  assert.equal(rollingSteps(0, 9), 9);
  assert.equal(rollingSteps(5, 5), 0);
});

test("rollingTokens 按从右往左的位数稳定标识数字列", () => {
  const tokens = rollingTokens("78,329");
  assert.deepEqual(
    tokens.map((token) => (token.kind === "digit" ? `${token.key}:${token.digit}` : token.text)),
    ["d:4:7", "d:3:8", ",", "d:2:3", "d:1:2", "d:0:9"],
  );
});

test("rollingTokens 保留货币、小数、负号与单位符号", () => {
  const tokens = rollingTokens("$0.023789");
  assert.equal(tokens.length, 9);
  assert.deepEqual(tokens.filter((token) => token.kind === "symbol").map((token) => token.text), ["$", "."]);
  const duration = rollingTokens("3.18 s");
  assert.deepEqual(
    duration.map((token) => (token.kind === "digit" ? token.key : token.text)),
    ["d:2", ".", "d:1", "d:0", " s"],
  );
});

test("rollingTokens 在位数变化时保留低位数字列并处理空值占位", () => {
  const short = rollingTokens("46");
  const long = rollingTokens("1,246");
  assert.deepEqual(short.map((token) => token.kind === "digit" ? token.key : token.text), ["d:1", "d:0"]);
  assert.deepEqual(long.map((token) => token.kind === "digit" ? token.key : token.text), ["d:3", ",", "d:2", "d:1", "d:0"]);
  assert.deepEqual(rollingTokens("—"), [{ kind: "symbol", key: "s:0:—", text: "—" }]);
});

test("ROLL_DURATION_MS 为 900 毫秒", () => {
  assert.equal(ROLL_DURATION_MS, 900);
});
