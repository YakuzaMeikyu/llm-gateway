import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { compactUrl, formatBytes, formatDate } from "../src/format.ts";
import { categoryAccent } from "../src/market/categories.ts";
import { MARKET_PLUGINS, PLUGIN_CATEGORIES } from "../src/market/plugins.ts";

const webSrc = new URL("../src/", import.meta.url);

test("compactUrl 对长路径与查询串做短展示", () => {
  assert.equal(compactUrl("https://mcp.example.test/mcp/8f3c2a91b7d64e50a2c9e1173b6f04d2"), "mcp.example.test/mcp/…04d2");
  assert.equal(compactUrl("https://mcp.example.test/mcp"), "mcp.example.test/mcp");
  assert.equal(compactUrl("https://mcp.example.test/search?id=demo-legacy"), "mcp.example.test/search");
  assert.equal(compactUrl("https://mcp.example.test/knowledge/v1/stream/9b2f7c1e4a8d"), "mcp.example.test/knowledge/…4a8d");
  assert.equal(compactUrl(""), "");
  assert.equal(compactUrl("   "), "");
  const raw = "not-a-url-" + "x".repeat(60) + "tail";
  const short = compactUrl(raw);
  assert.equal(short.length, 33);
  assert.ok(short.endsWith("…tail"));
  assert.ok(short.length < raw.length);
});

test("compactUrl 不暴露查询串中的凭据", () => {
  const shown = compactUrl("https://mcp.example.test/mcp?token=secret-demo-token");
  assert.equal(shown, "mcp.example.test/mcp");
  assert.ok(!shown.includes("secret"));
});

test("formatDate 与 formatBytes 输出稳定", () => {
  assert.equal(formatDate(0), "未知");
  assert.match(formatDate(1798092440.44), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KiB");
  assert.equal(formatBytes(3 * 1024 * 1024), "3.00 MiB");
});

test("market 分类强调色映射稳定", () => {
  assert.equal(categoryAccent("办公效率"), "gold");
  assert.equal(categoryAccent("研究分析"), "violet");
  assert.equal(categoryAccent("数据分析"), "violet");
  assert.equal(categoryAccent("数据看板"), "green");
  assert.equal(categoryAccent("工具"), "teal");
  assert.equal(categoryAccent("验证"), "blue");
  assert.equal(categoryAccent("工程"), "rose");
  assert.equal(categoryAccent("其他"), "blue");
});

test("Skill 市场不再包含样例技能", () => {
  assert.equal(existsSync(new URL("market/samples.ts", webSrc)), false);
  const view = readFileSync(new URL("views/SkillMarketView.tsx", webSrc), "utf8");
  assert.doesNotMatch(view, /SAMPLE_SKILLS|entryFromSample|findSampleSkill|样例|sample-/);
});

test("插件目录仅包含预装插件", () => {
  const keys = new Set<string>();
  const packages = new Set<string>();
  for (const plugin of MARKET_PLUGINS) {
    assert.ok(!keys.has(plugin.key), `插件 key 重复：${plugin.key}`);
    assert.ok(!packages.has(plugin.packageName), `插件包名重复：${plugin.packageName}`);
    keys.add(plugin.key);
    packages.add(plugin.packageName);
    assert.equal(plugin.preinstalled, true, `非预装插件不应出现在目录：${plugin.key}`);
    assert.equal("sample" in plugin, false, `插件不应包含样例标记：${plugin.key}`);
    assert.ok(plugin.title.trim().length > 0);
    assert.ok(plugin.description.trim().length > 0);
    assert.ok(plugin.version.trim().length > 0);
    assert.ok(plugin.author.trim().length > 0);
    assert.ok(plugin.highlights.length > 0);
    assert.ok(plugin.content.trim().length > 50);
  }
  assert.deepEqual(MARKET_PLUGINS.map((plugin) => plugin.key), ["dsh-wechat", "dsh-live-compact"]);
  assert.equal(PLUGIN_CATEGORIES[0], "全部");
  assert.ok(PLUGIN_CATEGORIES.length >= 3);
});

test("插件市场视图不再包含样例演示安装", () => {
  const view = readFileSync(new URL("views/PluginMarketView.tsx", webSrc), "utf8");
  assert.doesNotMatch(view, /样例|sample|localStorage|demoInstalls/i);
});
