import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE_ROOT = new URL("../src/", import.meta.url).pathname;

const DIALOG_MARKERS = [
  /<FlowModal\b/,
  /<FormDialog\b/,
  /createPortal\(/,
  /role="dialog"/,
];

function sourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...sourceFiles(full));
    } else if (entry.name.endsWith(".tsx")) {
      files.push(full);
    }
  }
  return files;
}

function fieldCount(source) {
  return (source.match(/className="field(?:\s[^"]*)?"/g) ?? []).length;
}

export function flatFormFindings(source) {
  const reasons = [];
  if (/<form\b/.test(source)) reasons.push("<form>");
  if (/\bform-grid\b/.test(source)) reasons.push("form-grid");
  if (/\bversion-form\b/.test(source)) reasons.push("version-form");
  if (/\bcfg-form\b/.test(source)) reasons.push("cfg-form");
  if (fieldCount(source) >= 2) reasons.push("多个 .field 表单项");
  if (fieldCount(source) >= 1 && /<textarea\b/.test(source)) reasons.push("textarea 表单项");
  if (/<textarea\b/.test(source)) reasons.push("页面内 textarea 表单项");
  if (reasons.length === 0) return [];
  if (DIALOG_MARKERS.some((pattern) => pattern.test(source))) return [];
  return reasons;
}

test("前端提交型表单必须位于浮窗或弹窗容器中", () => {
  const findings = [];
  for (const file of sourceFiles(SOURCE_ROOT)) {
    const relative = file.replace(SOURCE_ROOT, "web/src/");
    const source = readFileSync(file, "utf8");
    const reasons = flatFormFindings(source);
    if (reasons.length > 0) findings.push(`${relative}: ${reasons.join("、")}`);
  }
  assert.deepEqual(findings, [], `发现平铺提交表单：\n${findings.join("\n")}`);
});

test("版本信息与镜像发布页面不直接平铺提交表单", () => {
  const versionSource = readFileSync(new URL("../src/views/VersionInfoView.tsx", import.meta.url), "utf8");
  const rolloutSource = readFileSync(new URL("../src/views/RolloutView.tsx", import.meta.url), "utf8");
  for (const [name, source] of [["VersionInfoView.tsx", versionSource], ["RolloutView.tsx", rolloutSource]]) {
    assert.doesNotMatch(source, /<form\b/, `${name} 不应包含平铺 <form>`);
    assert.doesNotMatch(source, /\bform-grid\b/, `${name} 不应包含平铺 form-grid`);
    assert.doesNotMatch(source, /\bversion-form\b/, `${name} 不应包含平铺 version-form`);
    assert.doesNotMatch(source, /\bcfg-form\b/, `${name} 不应包含平铺 cfg-form`);
  }
  for (const flow of ["RepoFlow", "SnapshotSyncFlow", "SnapshotImportFlow", "ReleaseFlow", "ReleaseApplyFlow"]) {
    assert.match(versionSource, new RegExp(`\\b${flow}\\b`), `VersionInfoView 应通过 ${flow} 浮窗完成操作`);
  }
  assert.match(rolloutSource, /\bRolloutFlow\b/, "RolloutView 应通过 RolloutFlow 浮窗编辑发布配置");
});

test("平铺表单检测器拦截无弹窗的表单并放行弹窗表单", () => {
  const flat = `
    <section>
      <div className="form-grid">
        <div className="field"><label>名称</label><input /></div>
        <div className="field"><label>URL</label><input /></div>
      </div>
      <button type="submit">保存</button>
    </section>
  `;
  assert.ok(flatFormFindings(flat).length > 0, "无弹窗的多字段表单应被检出");

  const flatTextarea = `
    <div className="field"><label>说明</label><textarea /></div>
    <button>保存</button>
  `;
  assert.ok(flatFormFindings(flatTextarea).length > 0, "无弹窗的 textarea 表单项应被检出");

  const pageTextarea = `
    <div className="card"><textarea /></div>
    <button>保存</button>
  `;
  assert.ok(flatFormFindings(pageTextarea).length > 0, "无弹窗的页面内 textarea 应被通用规则拦截");

  const modal = `
    <FlowModal title="编辑">
      <div className="form-grid">
        <div className="field"><input /></div>
        <div className="field"><input /></div>
      </div>
    </FlowModal>
  `;
  assert.deepEqual(flatFormFindings(modal), [], "浮窗内表单应被放行");

  const dialog = `
    <div role="dialog"><div className="field"><input /></div><textarea /></div>
  `;
  assert.deepEqual(flatFormFindings(dialog), [], "弹窗容器内表单应被放行");

  const instantSelect = `
    <div className="field">
      <label>版本策略</label>
      <select><option>跟随灰度</option></select>
    </div>
  `;
  assert.deepEqual(flatFormFindings(instantSelect), [], "单个即时下拉控件不按平铺表单拦截");
});
