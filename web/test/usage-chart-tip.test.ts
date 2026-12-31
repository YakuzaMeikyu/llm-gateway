import test from "node:test";
import assert from "node:assert/strict";
import { computeTipTransform } from "../src/views/usageChart.ts";

test("computeTipTransform 默认位于锚点右下方", () => {
  assert.equal(
    computeTipTransform({ x: 100, y: 120 }, { width: 288, height: 240 }, { width: 1280, height: 800 }),
    "translate3d(114px, 134px, 0)",
  );
});

test("computeTipTransform 在右边缘与下边缘翻转", () => {
  assert.equal(
    computeTipTransform({ x: 1100, y: 700 }, { width: 288, height: 240 }, { width: 1280, height: 800 }),
    "translate3d(798px, 446px, 0)",
  );
});

test("computeTipTransform 贴边时保持最小边距", () => {
  assert.equal(
    computeTipTransform({ x: -100, y: -100 }, { width: 288, height: 240 }, { width: 1280, height: 800 }),
    "translate3d(8px, 8px, 0)",
  );
  assert.equal(
    computeTipTransform({ x: 600, y: 400 }, { width: 2000, height: 2000 }, { width: 1280, height: 800 }),
    "translate3d(8px, 8px, 0)",
  );
});
