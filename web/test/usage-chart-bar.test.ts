import test from "node:test";
import assert from "node:assert/strict";
import { BAR_MAX_WIDTH, BAR_STAGGER_MAX_MS, barDelayMs, chartBarWidth } from "../src/views/usageChart.ts";

test("barDelayMs 首柱无延迟且单桶不延迟", () => {
  assert.equal(barDelayMs(0, 8), 0);
  assert.equal(barDelayMs(0, 1), 0);
  assert.equal(barDelayMs(5, 1), 0);
  assert.equal(barDelayMs(0, 0), 0);
});

test("barDelayMs 在全部柱体间均匀分散且不集中于前十柱", () => {
  const delays = Array.from({ length: 30 }, (_, index) => barDelayMs(index, 30));
  assert.ok(delays[delays.length - 1] > 150);
  assert.ok(delays[delays.length - 1] <= BAR_STAGGER_MAX_MS);
  assert.ok(delays[10] < delays[29]);
  for (let index = 1; index < delays.length; index += 1) {
    assert.ok(delays[index] > delays[index - 1]);
  }
});

test("barDelayMs 对柱数较少的图表保留固定步进", () => {
  assert.deepEqual(
    Array.from({ length: 8 }, (_, index) => barDelayMs(index, 8)),
    [0, 24, 48, 72, 96, 120, 144, 168],
  );
  assert.equal(barDelayMs(99, 8), 168);
});

test("barDelayMs 大量柱体仍平滑递增且总延迟受限", () => {
  const delays = Array.from({ length: 120 }, (_, index) => barDelayMs(index, 120));
  assert.equal(delays[0], 0);
  assert.ok(delays[119] <= BAR_STAGGER_MAX_MS);
  for (let index = 1; index < delays.length; index += 1) {
    assert.ok(delays[index] >= delays[index - 1]);
  }
});

test("chartBarWidth 限制最小与最大柱宽", () => {
  assert.equal(chartBarWidth(1), 2);
  assert.ok(Math.abs(chartBarWidth(50) - 31) < 1e-9);
  assert.equal(chartBarWidth(200), BAR_MAX_WIDTH);
});
