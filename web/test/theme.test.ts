import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_THEME,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  applyTheme,
  readStoredTheme,
  switchThemeWithAnimation,
  themeFromStored,
  writeStoredTheme,
} from "../src/theme.ts";

const stylesheet = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const appSource = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const toggleSource = readFileSync(new URL("../src/components/ThemeToggle.tsx", import.meta.url), "utf8");
const usageSource = readFileSync(new URL("../src/views/UsageView.tsx", import.meta.url), "utf8");
const usageModelSource = readFileSync(new URL("../src/views/usageModel.ts", import.meta.url), "utf8");
const whaleSource = readFileSync(new URL("../src/components/WhaleBackdrop.tsx", import.meta.url), "utf8");

test("主题偏好默认深色并可持久化读写", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
  assert.equal(DEFAULT_THEME, "dark");
  assert.equal(readStoredTheme(storage), "dark");
  writeStoredTheme(storage, "light");
  assert.equal(storage.getItem(THEME_STORAGE_KEY), "light");
  assert.equal(readStoredTheme(storage), "light");
  assert.equal(readStoredTheme(null), "dark");
  assert.equal(themeFromStored("invalid"), "dark");
  assert.deepEqual(THEME_OPTIONS.map((item) => item.value), ["dark", "light"]);
});

test("applyTheme 切换 data-theme 与 color-scheme", () => {
  const dataset: Record<string, string> = {};
  const style: Record<string, string> = {};
  const root = { dataset, style } as unknown as HTMLElement;
  applyTheme("light", root);
  assert.equal(dataset.theme, "light");
  assert.equal(style.colorScheme, "light");
  applyTheme("dark", root);
  assert.equal(dataset.theme, "dark");
  assert.equal(style.colorScheme, "dark");
});

test("主题切换使用圆形 View Transition 动画并尊重减少动态效果", () => {
  const properties = new Map<string, string>();
  const classes = new Set<string>();
  let update: (() => void) | undefined;
  const doc = {
    documentElement: {
      style: { setProperty: (name: string, value: string) => properties.set(name, value) },
      classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) },
    },
    startViewTransition: (callback: () => void) => {
      update = callback;
      return { finished: Promise.resolve() };
    },
  };
  let committed = 0;
  switchThemeWithAnimation(() => { committed += 1; }, { x: 1300, y: 60 }, { document: doc as unknown as Document, viewport: { width: 1400, height: 1100 }, reducedMotion: false });
  assert.ok(update, "应注册 View Transition 回调");
  assert.equal(committed, 0);
  update();
  assert.equal(committed, 1);
  assert.equal(properties.get("--theme-origin-x"), "1300px");
  assert.equal(properties.get("--theme-origin-y"), "60px");
  assert.equal(properties.get("--theme-origin-r"), `${Math.ceil(Math.hypot(1300, 1040))}px`);
  assert.ok(classes.has("theme-switching"));
  const reducedDoc = {
    ...doc,
    startViewTransition: () => {
      throw new Error("减少动态效果时不应启动 View Transition");
    },
  };
  let reducedCommitted = 0;
  switchThemeWithAnimation(() => { reducedCommitted += 1; }, undefined, {
    document: reducedDoc as unknown as Document,
    viewport: { width: 1400, height: 1100 },
    reducedMotion: true,
  });
  assert.equal(reducedCommitted, 1);
});

test("样式表同时定义深色与浅色主题令牌且主按钮方向不同", () => {
  const darkStart = stylesheet.indexOf(":root,\n[data-theme=\"dark\"]");
  const lightStart = stylesheet.indexOf("[data-theme=\"light\"]");
  assert.ok(darkStart >= 0, "缺少深色主题令牌块");
  assert.ok(lightStart > darkStart, "缺少浅色主题令牌块");
  const darkBlock = stylesheet.slice(darkStart, lightStart);
  const lightBlock = stylesheet.slice(lightStart, stylesheet.indexOf("}", lightStart));
  for (const token of ["--bg", "--surface", "--text", "--border", "--primary", "--sidebar-bg", "--topbar-bg", "--btn-primary-bg", "--hero-title", "--chart-ok"]) {
    assert.match(darkBlock, new RegExp(`${token}:`), `深色主题缺少 ${token}`);
    assert.match(lightBlock, new RegExp(`${token}:`), `浅色主题缺少 ${token}`);
  }
  assert.match(darkBlock, /--bg:\s*#0a0a0a/);
  assert.match(lightBlock, /--bg:\s*#f9f8f8/);
  assert.match(darkBlock, /--btn-primary-bg:\s*#ffffff/);
  assert.match(lightBlock, /--btn-primary-bg:\s*#4764f8/);
});

function tokenValue(block: string, token: string): string {
  const match = block.match(new RegExp(`${token}:\\s*([^;]+);`));
  assert.ok(match, `缺少 ${token}`);
  return match[1].trim();
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const [r, g, b] = channels.map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("两套主题的主按钮文字对比度均达到 4.5", () => {
  const darkStart = stylesheet.indexOf(":root,\n[data-theme=\"dark\"]");
  const lightStart = stylesheet.indexOf("[data-theme=\"light\"]");
  const darkBlock = stylesheet.slice(darkStart, lightStart);
  const lightBlock = stylesheet.slice(lightStart, stylesheet.indexOf("}", lightStart));
  for (const block of [darkBlock, lightBlock]) {
    const ratio = contrast(tokenValue(block, "--btn-primary-bg"), tokenValue(block, "--btn-primary-fg"));
    assert.ok(ratio >= 4.5, `主按钮对比度不足：${ratio.toFixed(2)}`);
  }
});

test("顶栏提供紧凑纯图标主题切换按钮且界面不再显示 Node 26 文案", () => {
  assert.match(appSource, /<ThemeToggle theme=\{theme\} onChange=\{selectTheme\} \/>/);
  assert.match(appSource, /useState<Theme>\(\(\) => readStoredTheme\(window\.localStorage\)\)/);
  assert.doesNotMatch(appSource, /Node 26/);
  assert.match(appSource, /switchThemeWithAnimation/);
  assert.match(appSource, /flushSync/);
  assert.match(toggleSource, /aria-pressed=/);
  assert.match(toggleSource, /aria-label=/);
  assert.match(toggleSource, /THEME_OPTIONS/);
  assert.match(toggleSource, /getBoundingClientRect/);
  assert.doesNotMatch(toggleSource.replace(/`[^`]*`/g, ""), /\{option\.label\}/);
  assert.match(stylesheet, /\.theme-toggle button\s*\{[^}]*width:\s*28px;\s*height:\s*28px;[^}]*padding:\s*0/s);
  assert.match(stylesheet, /html\.theme-switching/);
  assert.match(stylesheet, /::view-transition-new\(root\)\s*\{[^}]*animation:\s*theme-reveal/s);
  assert.match(stylesheet, /@keyframes theme-reveal/);
  assert.match(stylesheet, /@media \(prefers-reduced-motion: reduce\)/);
});

test("用量图表配色改用主题 CSS 变量", () => {
  const usageChartSource = `${usageSource}\n${usageModelSource}`;
  assert.doesNotMatch(usageChartSource, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(usageChartSource, /var\(--chart-ok\)/);
  assert.match(usageChartSource, /var\(--chart-axis\)/);
});

test("进入容器的穿透动画与鲸鱼背影使用主题令牌", () => {
  const darkStart = stylesheet.indexOf(":root,\n[data-theme=\"dark\"]");
  const lightStart = stylesheet.indexOf("[data-theme=\"light\"]");
  const darkBlock = stylesheet.slice(darkStart, lightStart);
  const lightBlock = stylesheet.slice(lightStart, stylesheet.indexOf("}", lightStart));
  for (const token of ["--tunnel-bg", "--tunnel-fg", "--tunnel-eyebrow", "--tunnel-steps-bg", "--tunnel-steps-done-bg", "--tunnel-live-dot", "--whale-dot", "--whale-code", "--session-bar-bg", "--session-tool-fg"]) {
    assert.match(darkBlock, new RegExp(`${token}:`), `深色主题缺少 ${token}`);
    assert.match(lightBlock, new RegExp(`${token}:`), `浅色主题缺少 ${token}`);
  }
  assert.match(darkBlock, /--whale-dot:\s*#f7ad31/);
  assert.match(lightBlock, /--whale-dot:\s*#4d6bfe/);
  assert.notEqual(tokenValue(darkBlock, "--tunnel-bg"), tokenValue(lightBlock, "--tunnel-bg"));
  assert.match(stylesheet, /\.portal-tunnel\s*\{[^}]*background:\s*var\(--tunnel-bg\)/s);
  assert.match(stylesheet, /\.whale-dots\s*\{[^}]*color:\s*var\(--whale-dot\)/s);
  assert.match(stylesheet, /\.portal-session\s*\{[^}]*background:\s*var\(--session-bg\)/s);
  assert.match(whaleSource, /getPropertyValue\("--whale-code"\)/);
  assert.doesNotMatch(whaleSource, /#c9d4e4/);
  assert.doesNotMatch(whaleSource, /#d9bb7d/);
  assert.match(whaleSource, /new MutationObserver/);
  assert.match(whaleSource, /attributeFilter: \["data-theme"\]/);
});
