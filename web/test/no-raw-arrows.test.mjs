import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE_ROOT = new URL("../src/", import.meta.url).pathname;
const SOURCE_EXTENSIONS = [".ts", ".tsx", ".css"];
const ARROW_PATTERN = /[\u2190-\u21ff\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]/gu;

function sourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...sourceFiles(full));
    } else if (SOURCE_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) {
      files.push(full);
    }
  }
  return files;
}

test("web 源码不使用 raw 箭头字符，方向箭头统一使用 lucide 图标", () => {
  const findings = [];
  for (const file of sourceFiles(SOURCE_ROOT)) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      for (const match of line.matchAll(ARROW_PATTERN)) {
        const codePoint = match[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0");
        findings.push(`${file.replace(SOURCE_ROOT, "web/src/")}:${index + 1} U+${codePoint}`);
      }
    });
  }
  assert.deepEqual(findings, [], `发现 raw 箭头字符：\n${findings.join("\n")}`);
});
