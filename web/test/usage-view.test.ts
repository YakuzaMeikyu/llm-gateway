import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type {
  UsageCurrencyCost,
  UsageMetrics,
  UsageRecord,
  UsageSeriesPoint,
  UsageStats,
} from "../src/api.ts";
import {
  DIMENSIONS,
  DAY,
  HOUR,
  METRIC_META,
  RANGE_PRESETS,
  RECENT_LIMITS,
  SERIES_METRICS,
  TOKEN_COLORS,
  TOKEN_SCOPE_TIP,
  axisLabel,
  axisMax,
  barBackground,
  buildBreakdown,
  buildChartLabels,
  buildTrendBars,
  chartEmptyMessage,
  chartTipRows,
  computeLabelIndices,
  currencySymbol,
  dimensionHintText,
  fmtBucketLabel,
  fmtCostList,
  fmtCountInt,
  fmtCountPercent,
  fmtCountRatio,
  fmtFullDateTime,
  fmtInt,
  fmtMetricValue,
  fmtMicros,
  fmtMs,
  fmtPercent,
  fmtRecentTime,
  fmtShortDateTime,
  pad2,
  parseCustomRange,
  parseInputValue,
  presetRange,
  pricePeriodLabel,
  pricePeriodTone,
  rangeLabelText,
  summarizeTrend,
  targetFacetLabel,
  targetKey,
  targetRouteLabel,
  targetTitle,
  toInputValue,
  tokenParts,
  topModelRows,
  topUserRows,
  tzLabel,
  type Dimension,
  type SeriesMetric,
} from "../src/views/usageModel.ts";

function point(partial: Partial<UsageSeriesPoint> = {}): UsageSeriesPoint {
  return {
    bucketStart: Date.UTC(2026, 0, 1, 8, 0, 0),
    requests: 3,
    ok: 2,
    error: 1,
    cancelled: 0,
    promptTokens: 1000,
    cacheCreationTokens: 200,
    cacheReadTokens: 300,
    completionTokens: 500,
    totalTokens: 1500,
    costMicros: 1234567,
    ...partial,
  };
}

function metrics(partial: Partial<UsageMetrics> = {}): UsageMetrics {
  return {
    requests: 10,
    ok: 8,
    error: 1,
    cancelled: 1,
    promptTokens: 1000,
    cacheCreationTokens: 100,
    cacheReadTokens: 200,
    completionTokens: 300,
    totalTokens: 1300,
    costMicros: 500000,
    costByCurrency: [{ currency: "USD", costMicros: 500000, pricedRequests: 10 }],
    ...partial,
  };
}

function record(partial: Partial<UsageRecord> = {}): UsageRecord {
  return {
    id: 1,
    eventId: "evt-1",
    ts: 1767225600,
    minuteTs: 1767225600000,
    accountId: "acct-1",
    modelAlias: "gpt-alias",
    providerName: "provider-a",
    upstreamModel: "gpt-test",
    targetId: 3,
    routingBucket: 1,
    status: "ok",
    httpStatus: 200,
    promptTokens: 100,
    cacheCreationTokens: 10,
    cacheReadTokens: 20,
    completionTokens: 40,
    totalTokens: 140,
    inputPricePerM: 1,
    outputPricePerM: 2,
    cacheCreationPricePerM: 0.5,
    cacheReadPricePerM: 0.1,
    pricePeriod: "off_peak",
    currency: "USD",
    priceVersion: "v1",
    costMicros: 1000,
    durationMs: 500,
    ttftMs: null,
    error: null,
    endpoint: "/v1/chat/completions",
    stream: true,
    createdAt: 1767225600,
    effort: "medium",
    ...partial,
  };
}

function stats(): UsageStats {
  const user = { memberId: 1, memberNameMasked: "张*", userUniqueId: "u-1" };
  return {
    range: { from: 1000, to: 2000, bucket: "hour", tzOffset: 0 },
    totals: { ...metrics(), errorRate: 0.1 },
    series: [point()],
    byUser: [
      { ...metrics({ requests: 6 }), ...user, accountId: "acct-1" },
      { ...metrics({ requests: 4 }), memberId: null, memberNameMasked: null, userUniqueId: null, accountId: null },
    ],
    byTarget: [
      { ...metrics({ requests: 5 }), targetId: 3, providerName: "provider-a", upstreamModel: "gpt-test", effort: "medium", modelAlias: "alias-a" },
      { ...metrics({ requests: 2 }), targetId: null, providerName: null, upstreamModel: null, effort: null, modelAlias: "legacy-alias" },
    ],
    byUserTarget: [
      {
        ...metrics({ requests: 6 }),
        ...user,
        accountId: "acct-1",
        targetId: 3,
        providerName: "provider-a",
        upstreamModel: "gpt-test",
        effort: "medium",
        modelAlias: "alias-a",
      },
    ],
    byProvider: [
      { ...metrics({ requests: 7 }), providerName: "provider-a", upstreamModel: "gpt-test" },
      { ...metrics({ requests: 1 }), providerName: null, upstreamModel: null },
    ],
    byPricePeriod: [
      { ...metrics({ requests: 8 }), pricePeriod: "peak" },
      { ...metrics({ requests: 2 }), pricePeriod: "off_peak" },
      { ...metrics({ requests: 1 }), pricePeriod: null },
    ],
    recent: [record()],
    facets: {
      users: [{ ...user, accountId: "acct-1" }],
      targets: [{ targetId: 3, providerName: "provider-a", upstreamModel: "gpt-test", effort: "medium" }],
      providers: ["provider-a"],
      statuses: ["ok", "error"],
      pricePeriods: ["peak", "off_peak"],
    },
  };
}

test("tokenParts 拆分输入缓存并钳制缓存不超过输入", () => {
  const basic = tokenParts(point());
  assert.deepEqual(basic, { prompt: 1000, uncached: 500, cacheCreation: 200, cacheRead: 300, completion: 500, total: 1500 });

  const clamped = tokenParts(point({ promptTokens: 100, cacheCreationTokens: 80, cacheReadTokens: 50, completionTokens: 10, totalTokens: 999 }));
  assert.deepEqual(clamped, { prompt: 100, uncached: 0, cacheCreation: 80, cacheRead: 20, completion: 899, total: 999 });

  const fallback = tokenParts(point({ promptTokens: 100, cacheCreationTokens: -5, cacheReadTokens: undefined as never, completionTokens: 40, totalTokens: 100 }));
  assert.deepEqual(fallback, { prompt: 100, uncached: 100, cacheCreation: 0, cacheRead: 0, completion: 40, total: 140 });
});

test("presetRange 按预设生成时间范围", () => {
  assert.deepEqual(presetRange("all"), { from: null, to: null });
  const before = Date.now();
  const range7d = presetRange("7d");
  const after = Date.now();
  assert.ok(range7d.from !== null && range7d.to !== null);
  assert.ok(range7d.from >= before - 7 * DAY && range7d.from <= after - 7 * DAY);
  assert.ok(range7d.to >= before && range7d.to <= after);
  assert.equal(range7d.to - range7d.from, 7 * DAY);

  const range24h = presetRange("24h");
  assert.equal(range24h.to - range24h.from, DAY);
  const range30d = presetRange("30d");
  assert.equal(range30d.to - range30d.from, 30 * DAY);

  const today = presetRange("today");
  const start = new Date(today.from as number);
  assert.equal(start.getHours(), 0);
  assert.equal(start.getMinutes(), 0);
  assert.equal(start.getSeconds(), 0);
  assert.equal(start.getMilliseconds(), 0);
  assert.ok((today.to as number) >= (today.from as number));
});

test("输入时间格式化与解析可往返，非法值返回 null", () => {
  const ms = new Date(2026, 0, 2, 3, 4, 0, 0).getTime();
  const text = toInputValue(ms);
  assert.equal(text, "2026-01-02T03:04");
  assert.equal(parseInputValue(text), ms);
  assert.equal(parseInputValue(""), null);
  assert.equal(parseInputValue("not-a-date"), null);
  assert.equal(pad2(7), "07");
});

test("parseCustomRange 校验自定义时间范围并补齐结束秒", () => {
  const from = parseInputValue("2026-01-02T03:04");
  const to = parseInputValue("2026-01-03T04:05");
  assert.deepEqual(parseCustomRange("2026-01-02T03:04", "2026-01-03T04:05"), {
    error: null,
    range: { from, to: (to as number) + 59999 },
  });
  assert.deepEqual(parseCustomRange("2026-01-02T03:04", ""), { error: null, range: { from, to: null } });
  assert.deepEqual(parseCustomRange("", "2026-01-03T04:05"), { error: null, range: { from: null, to: (to as number) + 59999 } });
  assert.deepEqual(parseCustomRange("", ""), { error: "请选择开始或结束时间", range: null });
  assert.deepEqual(parseCustomRange("bad", "2026-01-03T04:05"), { error: "开始时间格式不正确", range: null });
  assert.deepEqual(parseCustomRange("2026-01-02T03:04", "bad"), { error: "结束时间格式不正确", range: null });
  assert.deepEqual(parseCustomRange("2026-01-03T04:05", "2026-01-02T03:04"), { error: "开始时间不能晚于结束时间", range: null });
});

test("Target 标题、路由标签与键在模型别名与未路由场景下稳定", () => {
  assert.equal(targetTitle({ upstreamModel: "gpt-test", modelAlias: "alias" }), "gpt-test");
  assert.equal(targetTitle({ upstreamModel: null, modelAlias: "alias" }), "alias");
  assert.equal(targetTitle({ upstreamModel: null, modelAlias: null }), "未知模型");
  assert.equal(targetRouteLabel({ providerName: null, upstreamModel: null, effort: null }), "未路由");
  assert.equal(targetRouteLabel({ providerName: "provider-a", upstreamModel: "gpt-test", effort: "high" }), "provider-a · effort high");
  assert.equal(targetRouteLabel({ providerName: "provider-a", upstreamModel: "gpt-test", effort: null }), "provider-a");
  assert.equal(targetRouteLabel({ providerName: null, upstreamModel: "gpt-test", effort: null }), "未路由");
  assert.equal(targetKey({ targetId: 3, modelAlias: "a" }), "target:3");
  assert.equal(targetKey({ targetId: null, modelAlias: "legacy" }), "unrouted:legacy");
  assert.equal(targetKey({ targetId: null }), "unrouted:");
  assert.equal(
    targetFacetLabel({ targetId: 3, providerName: "provider-a", upstreamModel: "gpt-test", effort: "medium" }),
    "gpt-test · provider-a · effort medium",
  );
  assert.equal(
    targetFacetLabel({ targetId: 3, providerName: null, upstreamModel: null, effort: null }),
    "未知模型",
  );
});

test("数值、耗时、百分比与时间格式化规则稳定", () => {
  assert.equal(fmtInt(1234), "1,234");
  assert.equal(fmtCountInt(1234.6), "1,235");
  assert.equal(fmtCountRatio(0.876), "87.6%");
  assert.equal(fmtCountPercent(12.34), "12.3%");
  assert.equal(fmtPercent(1, 3), "33.3%");
  assert.equal(fmtPercent(1, 0), "0.0%");
  assert.equal(fmtMs(null), "—");
  assert.equal(fmtMs(0), "0 ms");
  assert.equal(fmtMs(999), "999 ms");
  assert.equal(fmtMs(1500), "1.50 s");
  assert.equal(fmtMs(15000), "15.0 s");
  assert.equal(currencySymbol("USD"), "$");
  assert.equal(currencySymbol("CNY"), "¥");
  assert.equal(currencySymbol("EUR"), "€");
  assert.equal(currencySymbol(""), "");
  assert.equal(currencySymbol("JPY"), "JPY ");
  assert.equal(fmtMicros(0, "USD"), "$0.000000");
  assert.equal(fmtMicros(500000, "USD"), "$0.500000");
  assert.equal(fmtMicros(1234567, "CNY"), "¥1.2346");
  assert.equal(fmtMicros(1234567890, "USD"), "$1,234.57");
  const costs: UsageCurrencyCost[] = [
    { currency: "USD", costMicros: 1500000, pricedRequests: 1 },
    { currency: "CNY", costMicros: 2000000, pricedRequests: 1 },
  ];
  assert.equal(fmtCostList(costs), "$1.5000 + ¥2.0000");
  assert.equal(fmtCostList([]), "—");

  const ts = new Date(2026, 0, 2, 3, 4, 5, 0).getTime();
  assert.equal(fmtShortDateTime(ts), "01-02 03:04");
  assert.equal(fmtFullDateTime(ts), "2026-01-02 03:04");
  assert.equal(fmtRecentTime(ts), "01-02 03:04:05");
  assert.equal(fmtBucketLabel(ts, "hour"), "01-02 03:00");
  assert.equal(fmtBucketLabel(ts, "day"), "01-02");
  assert.match(tzLabel(), /^UTC[+-]\d{1,2}(:\d{2})?$/);
});

test("坐标轴上限与刻度标签覆盖整数、Token 与成本口径", () => {
  assert.deepEqual(axisMax(0, true), { max: 4, step: 1 });
  assert.deepEqual(axisMax(0, false), { max: 1, step: 0.25 });
  assert.deepEqual(axisMax(7, true), { max: 8, step: 2 });
  assert.deepEqual(axisMax(9, true), { max: 12, step: 3 });
  assert.deepEqual(axisMax(120, true), { max: 200, step: 50 });
  const decimalAxis = axisMax(1.2, false);
  assert.ok(Math.abs(decimalAxis.max - 2) < 1e-9);
  assert.ok(Math.abs(decimalAxis.step - 0.5) < 1e-9);

  assert.equal(axisLabel(0, "tokens", "USD"), "0");
  assert.equal(axisLabel(999, "requests", "USD"), "999");
  assert.equal(axisLabel(1000, "requests", "USD"), "1k");
  assert.equal(axisLabel(1500, "tokens", "USD"), "1.5k");
  assert.equal(axisLabel(2000000, "tokens", "USD"), "2M");
  assert.equal(axisLabel(2500000, "tokens", "USD"), "2.5M");
  assert.equal(axisLabel(1.5, "requests", "USD"), "1.5");
  assert.equal(axisLabel(0, "cost", "USD"), "$0");
  assert.equal(axisLabel(1500000, "cost", "USD"), "$1.5");
  assert.equal(axisLabel(500000, "cost", "CNY"), "¥0.5");
  assert.equal(axisLabel(1234500, "cost", "EUR"), "€1.23");
  assert.equal(axisLabel(5, "cost", "USD"), "$0.000005");
});

test("计费时段标签与样式映射", () => {
  assert.equal(pricePeriodLabel("peak"), "高峰时段");
  assert.equal(pricePeriodLabel("off_peak"), "低峰时段");
  assert.equal(pricePeriodLabel(null), "未标注");
  assert.equal(pricePeriodLabel("other"), "other");
  assert.equal(pricePeriodTone("peak"), "peak");
  assert.equal(pricePeriodTone("off_peak"), "off_peak");
  assert.equal(pricePeriodTone(null), "unknown");
  assert.equal(pricePeriodTone("other"), "unknown");
});

test("buildTrendBars 按指标生成柱体总量与分段", () => {
  const series = [point(), point({ bucketStart: Date.UTC(2026, 0, 1, 9), requests: 0, ok: 0, error: 0, cancelled: 0, costMicros: 0 })];
  const requestBars = buildTrendBars(series, "requests");
  assert.equal(requestBars[0].total, 3);
  assert.deepEqual(requestBars[0].segments.map((segment) => segment.value), [2, 1, 0]);
  assert.deepEqual(requestBars[0].segments.map((segment) => segment.color), ["var(--chart-ok)", "var(--chart-error)", "var(--chart-cancel)"]);
  assert.deepEqual(requestBars[1].segments.map((segment) => segment.value), [0, 0, 0]);

  const tokenBars = buildTrendBars(series, "tokens");
  assert.equal(tokenBars[0].total, 1500);
  assert.deepEqual(tokenBars[0].segments.map((segment) => segment.value), [500, 200, 300, 500]);
  assert.equal(tokenBars[0].segments.reduce((sum, segment) => sum + segment.value, 0), tokenBars[0].parts.total);
  assert.deepEqual(tokenBars[0].segments.map((segment) => segment.color), [
    TOKEN_COLORS.uncached,
    TOKEN_COLORS.cacheCreation,
    TOKEN_COLORS.cacheRead,
    TOKEN_COLORS.completion,
  ]);

  const costBars = buildTrendBars(series, "cost");
  assert.equal(costBars[0].total, 1234567);
  assert.deepEqual(costBars[0].segments, [{ value: 1234567, color: "var(--chart-cost)" }]);
  assert.equal(costBars[1].total, 0);
});

test("chartTipRows、标签与柱子配色一致", () => {
  const bar = buildTrendBars([point()], "tokens")[0];
  const rows = chartTipRows(bar, "USD");
  assert.deepEqual(rows.map((row) => row.label), ["请求", "总 Token", "输入", "未缓存输入", "缓存创建", "缓存读取", "输出", "缓存占输入", "成本"]);
  assert.equal(rows[0].value, "3（成功 2 · 错误 1 · 取消 0）");
  assert.equal(rows[1].value, "1,500");
  assert.equal(rows[1].strong, true);
  assert.equal(rows[3].value, "500");
  assert.equal(rows[3].color, TOKEN_COLORS.uncached);
  assert.equal(rows[7].value, "50.0%");
  assert.equal(rows[8].value, "$1.2346");

  const zero = chartTipRows(buildTrendBars([point({ promptTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, costMicros: 0 })], "requests")[0], "USD");
  assert.equal(zero[7].value, "—");
  assert.equal(zero[8].value, "—");

  const label = buildChartLabels([bar], "hour", "USD")[0];
  assert.ok(label.startsWith(`${fmtBucketLabel(bar.point.bucketStart, "hour")}；`));
  assert.ok(label.includes("总 Token 1,500"));

  assert.equal(barBackground("var(--chart-ok)"), "linear-gradient(180deg, var(--chart-ok-from), var(--chart-ok))");
  assert.equal(barBackground("var(--unknown)"), "var(--unknown)");
});

test("图表空状态、刻度标签与趋势汇总规则", () => {
  const bars = buildTrendBars(
    [point({ requests: 4 }), point({ bucketStart: Date.UTC(2026, 0, 1, 9), requests: 8 }), point({ bucketStart: Date.UTC(2026, 0, 1, 10), requests: 4 })],
    "requests",
  );
  const totals = { ...metrics({ requests: 16 }), errorRate: 0 };
  assert.equal(chartEmptyMessage({ ...totals, requests: 0 }, bars, "requests", 8), "当前筛选条件下暂无调用记录");
  assert.equal(chartEmptyMessage(totals, [], "requests", 8), "当前筛选条件下暂无调用记录");
  assert.equal(chartEmptyMessage(totals, bars, "cost", 0), "所选范围内没有已计价成本");
  assert.equal(chartEmptyMessage(totals, bars, "tokens", 0), "所选范围内没有 Token 数据");
  assert.equal(chartEmptyMessage(totals, bars, "requests", 8), "");

  assert.deepEqual([...computeLabelIndices(0)], []);
  assert.deepEqual([...computeLabelIndices(3)], [0, 1, 2]);
  assert.deepEqual([...computeLabelIndices(8)], [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([...computeLabelIndices(14)], [0, 3, 6, 9, 13]);
  assert.deepEqual([...computeLabelIndices(12)], [0, 2, 4, 6, 8, 10, 11]);

  const summary = summarizeTrend(bars, { max: 20, step: 5 });
  assert.equal(summary.peakIndex, 1);
  assert.equal(summary.peakBar, bars[1]);
  assert.equal(summary.metricTotal, 16);
  assert.equal(summary.averageTotal, 16 / 3);
  assert.ok(Math.abs(summary.meanRatio - 16 / 3 / 20) < 1e-9);
  assert.equal(summary.nonEmptyBuckets, 3);
  const tie = summarizeTrend(buildTrendBars([point({ requests: 5 }), point({ requests: 5 })], "requests"), { max: 10, step: 2.5 });
  assert.equal(tie.peakIndex, 0);
  const empty = summarizeTrend([], { max: 0, step: 1 });
  assert.equal(empty.peakIndex, -1);
  assert.equal(empty.peakBar, null);
  assert.equal(empty.metricTotal, 0);
  assert.equal(empty.averageTotal, 0);
  assert.equal(empty.meanRatio, 0);
});

test("Top 列表与统计维度表构建正确映射并限制条数", () => {
  const data = stats();
  for (let index = 0; index < 7; index += 1) {
    data.byUser.push({
      ...metrics({ requests: index + 1 }),
      memberId: index + 10,
      memberNameMasked: `用户${index}`,
      userUniqueId: `u-${index + 10}`,
      accountId: `acct-extra-${index}`,
    });
    data.byTarget.push({
      ...metrics({ requests: index + 1 }),
      targetId: index + 20,
      providerName: "provider-b",
      upstreamModel: `model-${index}`,
      effort: null,
      modelAlias: null,
    });
  }
  const users = topUserRows(data);
  assert.equal(users.length, 5);
  assert.equal(users[0].key, "user:acct-1");
  assert.equal(users[0].title, "acct-1");
  assert.equal(users[0].subtitle, "张* · u-1");
  assert.equal(users[0].accountId, "acct-1");
  assert.equal(users[1].title, "未知用户");
  assert.equal(users[1].subtitle, "未匹配成员");
  assert.equal(users[1].accountId, null);

  const models = topModelRows(data);
  assert.equal(models.length, 5);
  assert.equal(models[0].key, "target:3");
  assert.equal(models[0].title, "gpt-test");
  assert.equal(models[0].subtitle, "provider-a · effort medium");
  assert.equal(models[0].targetId, 3);
  assert.ok(models.every((row) => row.targetId !== null));
  assert.deepEqual(topUserRows(null), []);
  assert.deepEqual(topModelRows(null), []);

  const expectations: Array<[Dimension, string, string, string]> = [
    ["user", "用户", "user:acct-1", "acct-1"],
    ["target", "模型（Target）", "target:3", "gpt-test"],
    ["userTarget", "用户 × 模型", "ut:acct-1:target:3", "acct-1 × gpt-test"],
    ["pricePeriod", "计费时段", "period:peak", "高峰时段"],
    ["provider", "上游模型", "provider:provider-a:gpt-test", "provider-a"],
    ["overall", "上游模型", "provider:provider-a:gpt-test", "provider-a"],
  ];
  for (const [dimension, label, key, title] of expectations) {
    const breakdown = buildBreakdown(data, dimension);
    assert.equal(breakdown.label, label, dimension);
    assert.equal(breakdown.rows[0].key, key, dimension);
    assert.equal(breakdown.rows[0].title, title, dimension);
  }
  const targetRows = buildBreakdown(data, "target").rows;
  assert.equal(targetRows.length, 9);
  assert.equal(targetRows[1].subtitle, "未路由");
  const userTargetRow = buildBreakdown(data, "userTarget").rows[0];
  assert.equal(userTargetRow.subtitle, "张* · provider-a · effort medium");
  const periods = buildBreakdown(data, "pricePeriod").rows;
  assert.equal(periods[0].subtitle, "按高峰时段价格计费");
  assert.equal(periods[1].subtitle, "按低峰（空闲）时段价格计费");
  assert.equal(periods[2].key, "period:");
  assert.equal(periods[2].title, "未标注");
  assert.equal(periods[2].subtitle, "未命中路由或历史事件");
  const providers = buildBreakdown(data, "provider").rows;
  assert.equal(providers[1].title, "未路由");
  assert.equal(providers[1].subtitle, "—");
  assert.deepEqual(buildBreakdown(null, "user"), { label: "", rows: [] });

  assert.equal(dimensionHintText(data, "overall", 0), "整体 · 9 位用户 · 8 个 Target 模型");
  assert.equal(dimensionHintText(data, "target", 9), "共 9 组");
  assert.equal(dimensionHintText(null, "overall", 0), "整体 · 0 位用户 · 0 个 Target 模型");
});

test("范围标签、图例与预设常量保持完整", () => {
  const from = new Date(2026, 0, 2, 3, 4, 0, 0).getTime();
  const to = new Date(2026, 0, 3, 4, 5, 0, 0).getTime();
  assert.equal(rangeLabelText(from, to), "2026-01-02 03:04 ~ 2026-01-03 04:05");
  assert.equal(rangeLabelText(null, null), "最早 ~ 至今");
  assert.equal(rangeLabelText(null, to), "最早 ~ 2026-01-03 04:05");
  assert.deepEqual(RANGE_PRESETS.map((item) => item.key), ["today", "24h", "7d", "30d", "all", "custom"]);
  assert.deepEqual(DIMENSIONS.map((item) => item.key), ["overall", "user", "target", "userTarget", "provider", "pricePeriod"]);
  assert.deepEqual(SERIES_METRICS.map((item) => item.key), ["requests", "tokens", "cost"]);
  assert.deepEqual(RECENT_LIMITS, [20, 50, 100, 200]);
  const metricsList: SeriesMetric[] = ["requests", "tokens", "cost"];
  for (const metric of metricsList) {
    assert.ok(METRIC_META[metric].tip.length > 0);
    assert.ok(METRIC_META[metric].legend.length > 0);
  }
  assert.equal(HOUR, 3600000);
  assert.ok(TOKEN_SCOPE_TIP.includes("总 Token = 输入 + 输出"));
});

test("UsageView 视图接入纯模型、查询参数与核心区块", () => {
  const view = readFileSync(new URL("../src/views/UsageView.tsx", import.meta.url), "utf8");
  const model = readFileSync(new URL("../src/views/usageModel.ts", import.meta.url), "utf8");
  assert.match(view, /from "\.\/usageModel"/);
  assert.doesNotMatch(model, /from "react"/);
  assert.match(view, /api\s*\n?\s*\.usageStats\(\{/);
  for (const field of [
    "from: range.from ?? undefined",
    "to: range.to ?? undefined",
    "accountId: accountId || undefined",
    "targetId: targetId ? Number(targetId) : undefined",
    "status: status || undefined",
    "pricePeriod: pricePeriod || undefined",
    "tzOffset: new Date().getTimezoneOffset()",
    "recent: recentLimit",
  ]) {
    assert.ok(view.includes(field), `UsageView 的 usageStats 查询应包含 ${field}`);
  }
  for (const helper of [
    "presetRange",
    "parseCustomRange",
    "topUserRows",
    "topModelRows",
    "buildBreakdown",
    "dimensionHintText",
    "rangeLabelText",
    "buildTrendBars",
    "buildChartLabels",
    "computeLabelIndices",
    "chartEmptyMessage",
    "summarizeTrend",
  ]) {
    assert.ok(view.includes(helper), `UsageView 应使用 ${helper}`);
  }
  for (const title of ["总请求数", "成功率", "总 Token", "缓存 Token", "总成本", "平均耗时", "平均 TTFT"]) {
    assert.ok(view.includes(`title="${title}"`), `UsageView 应渲染 KPI：${title}`);
  }
  for (const marker of [
    "usageStats",
    "pickUser",
    "pickTarget",
    "TrendChart",
    "TopList",
    "BreakdownTable",
    "RecentTable",
    "setReloadKey",
    "重试",
    "usage-custom-range",
    "usage-error",
  ]) {
    assert.ok(view.includes(marker), `UsageView 应保留核心交互：${marker}`);
  }
  assert.match(view, /setAccountId\(target\)/);
  assert.match(view, /setTargetId\(String\(target\)\)/);
  assert.match(view, /setDimension\("user"\)/);
  assert.match(view, /setDimension\("target"\)/);
});

test("统计维度表切换维度时不重播行入场动画且横向滚动容器不产生纵向滚动条", () => {
  const stylesheet = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  const scrollBlocks = [...stylesheet.matchAll(/\.usage-table-scroll\s*\{([^}]*)\}/g)].map((match) => match[1]);
  assert.equal(scrollBlocks.length, 1, "应只有一条 .usage-table-scroll 规则");
  assert.match(scrollBlocks[0], /overflow-x:\s*auto/);
  assert.match(scrollBlocks[0], /overflow-y:\s*hidden/);
  const rowBlocks = [...stylesheet.matchAll(/\.usage-table-row[^{]*\{([^}]*)\}/g)].map((match) => match[1]);
  assert.ok(rowBlocks.length >= 2, "应包含表行规则与悬停规则");
  for (const block of rowBlocks) {
    assert.doesNotMatch(block, /\banimation(?:-name)?\s*:/, "统计维度表行不应重播入场动画");
  }
});
