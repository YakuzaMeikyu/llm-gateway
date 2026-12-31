import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const stylesheet = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const rolloutView = readFileSync(new URL("../src/views/RolloutView.tsx", import.meta.url), "utf8");

function blockFor(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = stylesheet.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `缺少 ${selector} 样式`);
  return match[1];
}

function declaration(block, property) {
  const match = block.match(new RegExp(`(?:^|;)\\s*${property}\\s*:([^;]+)`));
  return match ? match[1].trim() : null;
}

function splitTracks(value) {
  const tracks = [];
  let depth = 0;
  let current = "";
  for (const ch of value) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === " " && depth === 0) {
      if (current) tracks.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) tracks.push(current);
  return tracks;
}

test("成员预览使用横向排布的画廊卡片", () => {
  const members = blockFor(".rollout-members");
  assert.equal(declaration(members, "display"), "grid");
  const columns = declaration(members, "grid-template-columns");
  assert.ok(columns, "缺少成员画廊列定义");
  assert.match(columns, /^repeat\(auto-fill,\s*minmax\(\d+px,\s*1fr\)\)$/);
  const member = blockFor(".rollout-member");
  assert.match(declaration(member, "border") ?? "", /^1px solid/);
  assert.match(declaration(member, "border-radius") ?? "", /^\d+px$/);
});

test("镜像发布版本树为细长竖直侧栏与小节点", () => {
  const columns = splitTracks(declaration(blockFor(".rollout-columns"), "grid-template-columns") ?? "");
  assert.equal(columns.length, 2);
  const right = columns[1].match(/^(?:minmax\((\d+)px,\s*)?(\d+)px\)?$/);
  assert.ok(right, `右栏应使用固定或带上限的像素宽度，实际为 ${columns[1]}`);
  assert.ok(Number(right[2]) <= 280, `右栏宽度上限应不超过 280px，实际为 ${columns[1]}`);
  const card = blockFor(".rollout-version-card");
  assert.equal(declaration(card, "border"), "0");
  assert.equal(declaration(card, "background"), "transparent");
  assert.match(rolloutView, /className="rollout-versions-title"/);
});

test("Skill 版本树使用紧凑节点而非大卡片", () => {
  const card = blockFor(".skill-version-card");
  assert.equal(declaration(card, "border"), "0");
  assert.equal(declaration(card, "background"), "transparent");
  const node = blockFor(".skill-version-node");
  assert.ok(Number.parseInt(declaration(node, "width") ?? "99", 10) <= 12);
});
