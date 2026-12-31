import type {
  UsageCurrencyCost,
  UsageMetrics,
  UsageSeriesPoint,
  UsageStats,
} from "../api.ts";

export type RangePreset = "today" | "24h" | "7d" | "30d" | "all" | "custom";
export type Dimension = "overall" | "user" | "target" | "userTarget" | "provider" | "pricePeriod";
export type SeriesMetric = "requests" | "tokens" | "cost";

export interface BreakdownRow {
  key: string;
  title: string;
  subtitle: string;
  metrics: UsageMetrics;
}

export interface TopRow {
  key: string;
  title: string;
  subtitle: string;
  metrics: UsageMetrics;
  onPick?: () => void;
}

export interface TopUserRow {
  key: string;
  title: string;
  subtitle: string;
  metrics: UsageMetrics;
  accountId: string | null;
}

export interface TopModelRow {
  key: string;
  title: string;
  subtitle: string;
  metrics: UsageMetrics;
  targetId: number;
}

export interface TokenParts {
  prompt: number;
  uncached: number;
  cacheCreation: number;
  cacheRead: number;
  completion: number;
  total: number;
}

export interface TrendBar {
  point: UsageSeriesPoint;
  total: number;
  segments: Array<{ value: number; color: string }>;
  parts: TokenParts;
}

export interface ChartTipRow {
  label: string;
  value: string;
  sub?: boolean;
  strong?: boolean;
  color?: string;
}

export interface CustomRangeResult {
  error: string | null;
  range: { from: number | null; to: number | null } | null;
}

export const HOUR = 3600000;
export const DAY = 86400000;

export const RANGE_PRESETS: Array<{ key: RangePreset; label: string }> = [
  { key: "today", label: "今日" },
  { key: "24h", label: "近 24 小时" },
  { key: "7d", label: "近 7 天" },
  { key: "30d", label: "近 30 天" },
  { key: "all", label: "全部时间" },
  { key: "custom", label: "自定义" },
];

export const DIMENSIONS: Array<{ key: Dimension; label: string }> = [
  { key: "overall", label: "整体总览" },
  { key: "user", label: "按用户" },
  { key: "target", label: "按模型" },
  { key: "userTarget", label: "用户 × 模型" },
  { key: "provider", label: "上游模型" },
  { key: "pricePeriod", label: "按时段" },
];

export const SERIES_METRICS: Array<{ key: SeriesMetric; label: string }> = [
  { key: "requests", label: "请求数" },
  { key: "tokens", label: "Token" },
  { key: "cost", label: "成本" },
];

export const RECENT_LIMITS = [20, 50, 100, 200];

export const TOKEN_COLORS = {
  uncached: "var(--chart-ok)",
  cacheCreation: "var(--chart-cache-create)",
  cacheRead: "var(--chart-cache-read)",
  completion: "var(--chart-completion)",
};

export const TOKEN_SCOPE_TIP =
  "总 Token = 输入 + 输出。输入已包含缓存创建与缓存读取（两者是输入的子集），不重复累加。";

export const METRIC_META: Record<SeriesMetric, { legend: Array<{ color: string; label: string }>; tip: string }> = {
  requests: {
    legend: [
      { color: "var(--chart-ok)", label: "成功" },
      { color: "var(--chart-error)", label: "错误" },
      { color: "var(--chart-cancel)", label: "取消" },
    ],
    tip: "按时间桶堆叠展示成功、错误与取消的请求数；悬停或聚焦柱子查看该桶的 Token 分项、缓存占输入与成本。",
  },
  tokens: {
    legend: [
      { color: TOKEN_COLORS.uncached, label: "未缓存输入" },
      { color: TOKEN_COLORS.cacheCreation, label: "缓存创建" },
      { color: TOKEN_COLORS.cacheRead, label: "缓存读取" },
      { color: TOKEN_COLORS.completion, label: "输出" },
    ],
    tip: "按时间桶堆叠展示 Token：输入拆分为未缓存输入、缓存创建与缓存读取，输出单独一段；输入已包含缓存，堆叠总和等于总 Token。悬停或聚焦柱子查看该桶明细。",
  },
  cost: {
    legend: [{ color: "var(--chart-cost)", label: "成本" }],
    tip: "按时间桶展示已计价成本；悬停或聚焦柱子查看该桶的 Token 分项、请求数与成本。",
  },
};

export const BAR_STOPS: Record<string, { from: string; to: string }> = {
  "var(--chart-ok)": { from: "var(--chart-ok-from)", to: "var(--chart-ok)" },
  "var(--chart-error)": { from: "var(--chart-error-from)", to: "var(--chart-error)" },
  "var(--chart-cancel)": { from: "var(--chart-cancel-from)", to: "var(--chart-cancel)" },
  "var(--chart-cache-create)": { from: "var(--chart-cache-create-from)", to: "var(--chart-cache-create)" },
  "var(--chart-cache-read)": { from: "var(--chart-cache-read-from)", to: "var(--chart-cache-read)" },
  "var(--chart-completion)": { from: "var(--chart-completion-from)", to: "var(--chart-completion)" },
  "var(--chart-cost)": { from: "var(--chart-cost-from)", to: "var(--chart-cost)" },
};

export function tokenParts(point: UsageSeriesPoint): TokenParts {
  const prompt = point.promptTokens;
  const completion = Math.max(point.completionTokens, point.totalTokens - point.promptTokens);
  const rawCreation = Math.max(0, point.cacheCreationTokens ?? 0);
  const rawRead = Math.max(0, point.cacheReadTokens ?? 0);
  const cacheCreation = Math.min(rawCreation, prompt);
  const cacheRead = Math.min(rawRead, prompt - cacheCreation);
  const uncached = prompt - cacheCreation - cacheRead;
  return { prompt, uncached, cacheCreation, cacheRead, completion, total: prompt + completion };
}

const intFormatter = new Intl.NumberFormat("zh-CN");

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function presetRange(preset: Exclude<RangePreset, "custom">): { from: number | null; to: number | null } {
  if (preset === "all") return { from: null, to: null };
  const now = Date.now();
  if (preset === "today") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { from: start.getTime(), to: now };
  }
  const span = preset === "24h" ? DAY : preset === "7d" ? 7 * DAY : 30 * DAY;
  return { from: now - span, to: now };
}

export function toInputValue(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function parseInputValue(value: string): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

export function parseCustomRange(fromRaw: string, toRaw: string): CustomRangeResult {
  const start = parseInputValue(fromRaw);
  const endRaw = parseInputValue(toRaw);
  if (fromRaw && start === null) return { error: "开始时间格式不正确", range: null };
  if (toRaw && endRaw === null) return { error: "结束时间格式不正确", range: null };
  if (start === null && endRaw === null) return { error: "请选择开始或结束时间", range: null };
  const end = endRaw === null ? null : endRaw + 59999;
  if (start !== null && end !== null && start > end) return { error: "开始时间不能晚于结束时间", range: null };
  return { error: null, range: { from: start, to: end } };
}

export function targetTitle(target: { upstreamModel: string | null; modelAlias?: string | null }): string {
  return target.upstreamModel ?? target.modelAlias ?? "未知模型";
}

export function targetRouteLabel(target: { providerName: string | null; upstreamModel: string | null; effort: string | null }): string {
  if (target.providerName === null && target.upstreamModel === null) return "未路由";
  return [target.providerName, target.effort ? `effort ${target.effort}` : null].filter(Boolean).join(" · ") || "未路由";
}

export function targetKey(target: { targetId: number | null; modelAlias?: string | null }): string {
  return target.targetId !== null ? `target:${target.targetId}` : `unrouted:${target.modelAlias ?? ""}`;
}

export function targetFacetLabel(target: { targetId: number; providerName: string | null; upstreamModel: string | null; effort: string | null }): string {
  const title = targetTitle(target);
  const route = targetRouteLabel(target);
  return route === "未路由" ? title : `${title} · ${route}`;
}

export function fmtInt(value: number): string {
  return intFormatter.format(value);
}

export function fmtCountInt(value: number): string {
  return fmtInt(Math.round(value));
}

export function fmtCountRatio(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function fmtCountPercent(value: number): string {
  return `${value.toFixed(1)}%`;
}

export function fmtMs(value: number | null): string {
  if (value === null) return "—";
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 1 : 2)} s`;
  return `${Math.round(value)} ms`;
}

export function currencySymbol(currency: string): string {
  if (currency === "USD") return "$";
  if (currency === "CNY") return "¥";
  if (currency === "EUR") return "€";
  return currency ? `${currency} ` : "";
}

export function fmtMicros(micros: number, currency: string): string {
  const amount = micros / 1000000;
  const abs = Math.abs(amount);
  if (abs === 0) return `${currencySymbol(currency)}0.000000`;
  if (abs >= 1000) {
    return `${currencySymbol(currency)}${amount.toLocaleString("zh-CN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (abs >= 1) return `${currencySymbol(currency)}${amount.toFixed(4)}`;
  return `${currencySymbol(currency)}${amount.toFixed(6)}`;
}

export function fmtCostList(items: UsageCurrencyCost[]): string {
  if (items.length === 0) return "—";
  return items.map((item) => fmtMicros(item.costMicros, item.currency)).join(" + ");
}

export function fmtPercent(part: number, total: number): string {
  if (total <= 0) return "0.0%";
  return `${((part / total) * 100).toFixed(1)}%`;
}

export function fmtShortDateTime(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fmtFullDateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fmtRecentTime(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function fmtBucketLabel(ms: number, bucket: "hour" | "day"): string {
  const d = new Date(ms);
  if (bucket === "hour") return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:00`;
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function tzLabel(): string {
  const offset = -new Date().getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return `UTC${sign}${hours}${minutes ? `:${pad2(minutes)}` : ""}`;
}

export function axisMax(max: number, integer: boolean): { max: number; step: number } {
  if (!(max > 0)) return integer ? { max: 4, step: 1 } : { max: 1, step: 0.25 };
  const raw = max / 4;
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  const f = raw / base;
  const niceF = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  let step = niceF * base;
  if (integer) step = Math.max(1, Math.ceil(step));
  return { max: step * 4, step };
}

export function axisLabel(value: number, metric: SeriesMetric, currency: string): string {
  if (metric === "cost") {
    const symbol = currencySymbol(currency);
    if (value === 0) return `${symbol}0`;
    const amount = value / 1000000;
    const abs = Math.abs(amount);
    const decimals = abs >= 1 ? 2 : Math.min(6, Math.max(2, Math.ceil(-Math.log10(abs)) + 1));
    const text = amount.toFixed(decimals).replace(/0+$/, "").replace(/\.$/, "");
    return `${symbol}${text}`;
  }
  if (value >= 1000000) return `${(value / 1000000).toFixed(value % 1000000 === 0 ? 0 : 1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}k`;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function pricePeriodLabel(value: string | null): string {
  if (value === "peak") return "高峰时段";
  if (value === "off_peak") return "低峰时段";
  if (value === null) return "未标注";
  return value;
}

export function pricePeriodTone(value: string | null): string {
  if (value === "peak") return "peak";
  if (value === "off_peak") return "off_peak";
  return "unknown";
}

export function chartTipRows(bar: TrendBar, currency: string): ChartTipRow[] {
  const { point, parts } = bar;
  const costText = point.costMicros > 0 ? fmtMicros(point.costMicros, currency) : "—";
  const cacheTotal = parts.cacheCreation + parts.cacheRead;
  return [
    {
      label: "请求",
      value: `${fmtInt(point.requests)}（成功 ${fmtInt(point.ok)} · 错误 ${fmtInt(point.error)} · 取消 ${fmtInt(point.cancelled)}）`,
    },
    { label: "总 Token", value: fmtInt(parts.total), strong: true },
    { label: "输入", value: fmtInt(parts.prompt) },
    { label: "未缓存输入", value: fmtInt(parts.uncached), sub: true, color: TOKEN_COLORS.uncached },
    { label: "缓存创建", value: fmtInt(parts.cacheCreation), sub: true, color: TOKEN_COLORS.cacheCreation },
    { label: "缓存读取", value: fmtInt(parts.cacheRead), sub: true, color: TOKEN_COLORS.cacheRead },
    { label: "输出", value: fmtInt(parts.completion), color: TOKEN_COLORS.completion },
    { label: "缓存占输入", value: parts.prompt > 0 ? fmtPercent(cacheTotal, parts.prompt) : "—" },
    { label: "成本", value: costText },
  ];
}

export function barBackground(color: string): string {
  const stops = BAR_STOPS[color];
  return stops ? `linear-gradient(180deg, ${stops.from}, ${stops.to})` : color;
}

export function fmtMetricValue(value: number, metric: SeriesMetric, currency: string, average = false): string {
  if (metric === "cost") return fmtMicros(value, currency);
  if (metric === "tokens") return `${fmtInt(Math.round(value))} Token`;
  if (average) return `${value.toFixed(1)} 次`;
  return `${fmtInt(value)} 次`;
}

export function buildTrendBars(series: UsageSeriesPoint[], metric: SeriesMetric): TrendBar[] {
  return series.map((point) => {
    const parts = tokenParts(point);
    if (metric === "requests") {
      return {
        point,
        total: point.requests,
        parts,
        segments: [
          { value: point.ok, color: "var(--chart-ok)" },
          { value: point.error, color: "var(--chart-error)" },
          { value: point.cancelled, color: "var(--chart-cancel)" },
        ],
      };
    }
    if (metric === "tokens") {
      return {
        point,
        total: parts.total,
        parts,
        segments: [
          { value: parts.uncached, color: TOKEN_COLORS.uncached },
          { value: parts.cacheCreation, color: TOKEN_COLORS.cacheCreation },
          { value: parts.cacheRead, color: TOKEN_COLORS.cacheRead },
          { value: parts.completion, color: TOKEN_COLORS.completion },
        ],
      };
    }
    return {
      point,
      total: point.costMicros,
      parts,
      segments: [{ value: point.costMicros, color: "var(--chart-cost)" }],
    };
  });
}

export function buildChartLabels(bars: TrendBar[], bucket: "hour" | "day", currency: string): string[] {
  return bars.map((bar) => [
    fmtBucketLabel(bar.point.bucketStart, bucket),
    ...chartTipRows(bar, currency).map((row) => `${row.label} ${row.value}`),
  ].join("；"));
}

export function chartEmptyMessage(totals: UsageStats["totals"], bars: TrendBar[], metric: SeriesMetric, maxTotal: number): string {
  if (totals.requests === 0 || bars.length === 0) return "当前筛选条件下暂无调用记录";
  if (metric === "cost" && maxTotal === 0) return "所选范围内没有已计价成本";
  if (metric === "tokens" && maxTotal === 0) return "所选范围内没有 Token 数据";
  return "";
}

export function computeLabelIndices(count: number): Set<number> {
  const labelIndices = new Set<number>();
  if (count <= 8) {
    for (let index = 0; index < count; index += 1) labelIndices.add(index);
    return labelIndices;
  }
  const every = Math.ceil(count / 6);
  for (let index = 0; index < count; index += every) labelIndices.add(index);
  labelIndices.add(count - 1);
  const sortedIndices = [...labelIndices].sort((a, b) => a - b);
  if (sortedIndices.length >= 2) {
    const prev = sortedIndices[sortedIndices.length - 2];
    const last = sortedIndices[sortedIndices.length - 1];
    if (last - prev < Math.max(1, Math.ceil(every / 2)) && prev !== 0) labelIndices.delete(prev);
  }
  return labelIndices;
}

export function summarizeTrend(bars: TrendBar[], axis: { max: number; step: number }) {
  const peakIndex = bars.length > 0 ? bars.reduce((best, bar, index) => (bar.total > bars[best].total ? index : best), 0) : -1;
  const peakBar = peakIndex >= 0 ? bars[peakIndex] : null;
  const metricTotal = bars.reduce((sum, bar) => sum + bar.total, 0);
  const averageTotal = bars.length > 0 ? metricTotal / bars.length : 0;
  const meanRatio = axis.max > 0 ? Math.min(1, averageTotal / axis.max) : 0;
  const nonEmptyBuckets = bars.filter((bar) => bar.total > 0).length;
  return { peakIndex, peakBar, metricTotal, averageTotal, meanRatio, nonEmptyBuckets };
}

export function rangeLabelText(from: number | null, to: number | null): string {
  return `${from !== null ? fmtFullDateTime(from) : "最早"} ~ ${to !== null ? fmtFullDateTime(to) : "至今"}`;
}

export function topUserRows(data: UsageStats | null): TopUserRow[] {
  return (data?.byUser ?? []).slice(0, 5).map((row) => {
    const account = row.accountId;
    return {
      key: `user:${account ?? ""}`,
      title: account ?? "未知用户",
      subtitle: [row.memberNameMasked, row.userUniqueId].filter(Boolean).join(" · ") || "未匹配成员",
      metrics: row,
      accountId: account,
    };
  });
}

export function topModelRows(data: UsageStats | null): TopModelRow[] {
  return (data?.byTarget ?? [])
    .filter((row) => row.targetId !== null)
    .slice(0, 5)
    .map((row) => {
      const id = row.targetId as number;
      return {
        key: targetKey(row),
        title: targetTitle(row),
        subtitle: targetRouteLabel(row),
        metrics: row,
        targetId: id,
      };
    });
}

export function buildBreakdown(data: UsageStats | null, dimension: Dimension): { label: string; rows: BreakdownRow[] } {
  if (!data) return { label: "", rows: [] };
  if (dimension === "user") {
    return {
      label: "用户",
      rows: data.byUser.map((row) => ({
        key: `user:${row.accountId ?? ""}`,
        title: row.accountId ?? "未知用户",
        subtitle: [row.memberNameMasked, row.userUniqueId].filter(Boolean).join(" · ") || "未匹配成员",
        metrics: row,
      })),
    };
  }
  if (dimension === "target") {
    return {
      label: "模型（Target）",
      rows: data.byTarget.map((row) => ({
        key: targetKey(row),
        title: targetTitle(row),
        subtitle: targetRouteLabel(row),
        metrics: row,
      })),
    };
  }
  if (dimension === "userTarget") {
    return {
      label: "用户 × 模型",
      rows: data.byUserTarget.map((row) => ({
        key: `ut:${row.accountId ?? ""}:${targetKey(row)}`,
        title: `${row.accountId ?? "未知用户"} × ${targetTitle(row)}`,
        subtitle: [row.memberNameMasked, targetRouteLabel(row)].filter(Boolean).join(" · "),
        metrics: row,
      })),
    };
  }
  if (dimension === "pricePeriod") {
    return {
      label: "计费时段",
      rows: (data.byPricePeriod ?? []).map((row) => ({
        key: `period:${row.pricePeriod ?? ""}`,
        title: pricePeriodLabel(row.pricePeriod),
        subtitle:
          row.pricePeriod === "peak"
            ? "按高峰时段价格计费"
            : row.pricePeriod === "off_peak"
              ? "按低峰（空闲）时段价格计费"
              : "未命中路由或历史事件",
        metrics: row,
      })),
    };
  }
  return {
    label: "上游模型",
    rows: data.byProvider.map((row) => ({
      key: `provider:${row.providerName ?? ""}:${row.upstreamModel ?? ""}`,
      title: row.providerName ?? "未路由",
      subtitle: row.upstreamModel ?? "—",
      metrics: row,
    })),
  };
}

export function dimensionHintText(data: UsageStats | null, dimension: Dimension, rowCount: number): string {
  const targetCount = data ? data.byTarget.filter((row) => row.targetId !== null).length : 0;
  if (dimension === "overall") {
    return `整体 · ${data ? data.byUser.length : 0} 位用户 · ${targetCount} 个 Target 模型`;
  }
  return `共 ${rowCount} 组`;
}
