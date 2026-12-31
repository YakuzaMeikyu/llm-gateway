import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const stylesheet = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

test("镜像发布与版本信息页面不限制最大宽度", () => {
  for (const selector of [".rollout-page", ".version-page"]) {
    const blocks = stylesheet.match(new RegExp(`${selector.replace(".", "\\.")}\\s*\\{[^}]*\\}`, "g")) ?? [];
    assert.ok(blocks.length > 0, `缺少 ${selector} 样式`);
    for (const block of blocks) {
      assert.doesNotMatch(block, /\bmax-width\s*:/, `${selector} 不应限制最大宽度`);
    }
  }
});
