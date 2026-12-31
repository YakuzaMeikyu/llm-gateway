import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  api,
  type PricePeriod,
  type UsageCurrencyCost,
  type UsageFacets,
  type UsageMetrics,
  type UsageRecord,
  type UsageSeriesPoint,
  type UsageStats,
  type UsageUserFacet,
} from "../api";
import {
  DAY,
  DIMENSIONS,
  METRIC_META,
  RANGE_PRESETS,
  RECENT_LIMITS,
  SERIES_METRICS,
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
  dimensionHintText,
  fmtBucketLabel,
  fmtCountInt,
  fmtCountPercent,
  fmtCountRatio,
  fmtCostList,
  fmtFullDateTime,
  fmtInt,
  fmtMetricValue,
  fmtMicros,
  fmtMs,
  fmtRecentTime,
  fmtShortDateTime,
  parseCustomRange,
  presetRange,
  pricePeriodLabel,
  pricePeriodTone,
  rangeLabelText,
  summarizeTrend,
  targetFacetLabel,
  toInputValue,
  topModelRows,
  topUserRows,
  tzLabel,
  type BreakdownRow,
  type Dimension,
  type RangePreset,
  type SeriesMetric,
  type TopRow,
  type TrendBar,
} from "./usageModel";
import RollingNumber from "../components/RollingNumber";
import InfoTip from "../components/InfoTip";
import { barDelayMs, chartBarWidth, computeTipTransform } from "./usageChart";

interface Props {
  toast: (msg: string, err?: boolean) => void;
}

function CostRolling({ items, stacked = false }: { items: UsageCurrencyCost[]; stacked?: boolean }) {
  if (items.length === 0) return <>—</>;
  if (stacked) {
    return (
      <span className="usage-cost-stack">
        {items.map((item, index) => (
          <span key={`${item.currency || "none"}:${index}`}>
            <RollingNumber value={item.costMicros} format={(value) => fmtMicros(value, item.currency)} />
          </span>
        ))}
      </span>
    );
  }
  return (
    <>
      {items.map((item, index) => (
        <span key={`${item.currency || "none"}:${index}`}>
          {index > 0 ? " + " : ""}
          <RollingNumber value={item.costMicros} format={(value) => fmtMicros(value, item.currency)} />
        </span>
      ))}
    </>
  );
}

function KpiCard({ title, value, sub, tip }: { title: string; value: React.ReactNode; sub: string; tip: string }) {
  return (
    <div className="card usage-kpi">
      <div className="usage-kpi-title">
        <div className="card-title">{title}</div>
        <InfoTip title={title} content={tip} />
      </div>
      <div className="metric">{value}</div>
      <div className="usage-kpi-sub">{sub}</div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const tone = status === "ok" ? "sent" : status === "error" ? "failed" : status === "cancelled" ? "queued" : "unbound";
  const label = status === "ok" ? "成功" : status === "error" ? "错误" : status === "cancelled" ? "取消" : status;
  return <span className={`badge ${tone}`}>{label}</span>;
}

interface ChartAnchor {
  index: number;
  x: number;
  y: number;
}

const ChartBars = memo(function ChartBars({
  bars,
  axisMax,
  left,
  top,
  plotH,
  plotW,
  slot,
  barW,
  activeIndex,
  width,
  height,
  meanRatio,
}: {
  bars: TrendBar[];
  axisMax: number;
  left: number;
  top: number;
  plotH: number;
  plotW: number;
  slot: number;
  barW: number;
  activeIndex: number;
  width: number;
  height: number;
  meanRatio: number;
}) {
  const bottom = height - top - plotH;
  const radius = barW >= 5 ? "4px 4px 0 0" : undefined;
  return (
    <div className="usage-chart-bars-layer" aria-hidden="true">
      {bars.map((bar, index) => {
        const dimmed = activeIndex >= 0 && activeIndex !== index;
        return (
          <div
            key={bar.point.bucketStart}
            className="usage-chart-slot"
            style={{
              left: `${((left + slot * index) / width) * 100}%`,
              width: `${(slot / width) * 100}%`,
              top: `${(top / height) * 100}%`,
              height: `${(plotH / height) * 100}%`,
            }}
          >
            <span className={`usage-chart-band${activeIndex === index ? " is-active" : ""}`} />
            {bar.total > 0 && (
              <span
                className={`usage-chart-bar${dimmed ? " is-dim" : ""}`}
                style={{
                  left: `${(((slot - barW) / 2) / slot) * 100}%`,
                  width: `${(barW / slot) * 100}%`,
                  height: `${Math.min(100, (bar.total / axisMax) * 100)}%`,
                  borderRadius: radius,
                  animationDelay: `${barDelayMs(index, bars.length)}ms`,
                }}
              >
                {bar.segments.map((segment, segIndex) =>
                  segment.value > 0 ? (
                    <span
                      key={segIndex}
                      className="usage-chart-seg"
                      style={{ flexGrow: segment.value, background: barBackground(segment.color) }}
                    />
                  ) : null,
                )}
              </span>
            )}
          </div>
        );
      })}
      {meanRatio > 0 && bars.length > 1 && (
        <div
          className={`usage-chart-mean${meanRatio > 0.86 ? " is-below" : ""}`}
          style={{
            left: `${(left / width) * 100}%`,
            width: `${(plotW / width) * 100}%`,
            bottom: `${((bottom + meanRatio * plotH) / height) * 100}%`,
          }}
        >
          <span>均值</span>
        </div>
      )}
    </div>
  );
});

function TrendChart({
  stats,
  metric,
  onMetricChange,
}: {
  stats: UsageStats;
  metric: SeriesMetric;
  onMetricChange: (metric: SeriesMetric) => void;
}) {
  const { series, totals, range } = stats;
  const currency = totals.costByCurrency[0]?.currency ?? "USD";
  const meta = METRIC_META[metric];
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [pinned, setPinned] = useState<ChartAnchor | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const tipWrapRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const tipObserver = useRef<ResizeObserver | null>(null);
  const tipSize = useRef({ width: 288, height: 240 });
  const hitRefs = useRef<Array<SVGRectElement | null>>([]);
  const hoverFrame = useRef(0);
  const hoverAnchor = useRef<ChartAnchor | null>(null);
  const hoverIndexRef = useRef<number | null>(null);
  const pinnedRef = useRef<ChartAnchor | null>(null);
  const chartKeyRef = useRef({ stats: null as UsageStats | null, metric: "" as SeriesMetric, value: 0 });
  if (chartKeyRef.current.stats !== stats || chartKeyRef.current.metric !== metric) {
    chartKeyRef.current = { stats, metric, value: chartKeyRef.current.value + 1 };
  }
  const chartKey = chartKeyRef.current.value;

  function placeTip(anchor: ChartAnchor): void {
    const node = tipWrapRef.current;
    if (!node) return;
    node.style.transform = computeTipTransform(anchor, tipSize.current, {
      width: window.innerWidth,
      height: window.innerHeight,
    });
  }

  function cancelPendingHover(): void {
    if (hoverFrame.current) {
      cancelAnimationFrame(hoverFrame.current);
      hoverFrame.current = 0;
    }
  }

  function clearHover(): void {
    cancelPendingHover();
    hoverAnchor.current = null;
    if (hoverIndexRef.current !== null) {
      hoverIndexRef.current = null;
      setHoverIndex(null);
    }
  }

  function closeAll(): void {
    clearHover();
    if (pinnedRef.current !== null) {
      pinnedRef.current = null;
      setPinned(null);
    }
  }

  function setPin(next: ChartAnchor | null): void {
    pinnedRef.current = next;
    setPinned(next);
  }

  function queueHover(anchor: ChartAnchor): void {
    hoverAnchor.current = anchor;
    if (hoverFrame.current) return;
    hoverFrame.current = requestAnimationFrame(() => {
      hoverFrame.current = 0;
      const next = hoverAnchor.current;
      if (!next) return;
      if (hoverIndexRef.current !== next.index) {
        hoverIndexRef.current = next.index;
        setHoverIndex(next.index);
      }
      placeTip(next);
    });
  }

  const bars = useMemo<TrendBar[]>(() => buildTrendBars(series, metric), [series, metric]);
  const labels = useMemo(() => buildChartLabels(bars, range.bucket, currency), [bars, range.bucket, currency]);
  const maxTotal = bars.reduce((max, bar) => Math.max(max, bar.total), 0);
  const integerAxis = metric !== "cost";
  const axis = axisMax(maxTotal, integerAxis);
  const width = 960;
  const height = 224;
  const top = 14;
  const bottom = 30;
  const left = metric === "cost" ? 74 : 46;
  const right = 14;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const slot = bars.length > 0 ? plotW / bars.length : plotW;
  const barW = chartBarWidth(slot);
  const ticks = [0, 1, 2, 3, 4].map((index) => (axis.max * index) / 4);
  const labelIndices = computeLabelIndices(bars.length);
  const emptyMessage = chartEmptyMessage(totals, bars, metric, maxTotal);
  const candidateIndex = hoverIndex ?? pinned?.index ?? -1;
  const activeIndex = candidateIndex >= 0 && candidateIndex < bars.length ? candidateIndex : -1;
  const activeBar = activeIndex >= 0 ? bars[activeIndex] : null;
  const metricLabel = SERIES_METRICS.find((item) => item.key === metric)?.label ?? "";
  const { peakIndex, peakBar, metricTotal, averageTotal, meanRatio, nonEmptyBuckets } = summarizeTrend(bars, axis);
  const activeShare = activeBar && metricTotal > 0 ? (activeBar.total / metricTotal) * 100 : 0;
  const activeIsPeak = activeIndex >= 0 && activeIndex === peakIndex && maxTotal > 0;
  const hasActive = hoverIndex !== null || pinned !== null;
  const tipVisible = activeBar !== null;

  useEffect(() => {
    if (!tipVisible) return;
    const node = tipRef.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const box = entry?.borderBoxSize?.[0];
      if (box && box.inlineSize > 0 && box.blockSize > 0) {
        tipSize.current = { width: box.inlineSize, height: box.blockSize };
      }
      const anchor = hoverAnchor.current ?? pinnedRef.current;
      if (anchor) placeTip(anchor);
    });
    observer.observe(node);
    tipObserver.current = observer;
    return () => {
      observer.disconnect();
      if (tipObserver.current === observer) tipObserver.current = null;
    };
  }, [tipVisible]);

  useEffect(() => {
    cancelPendingHover();
    hoverAnchor.current = null;
    hoverIndexRef.current = null;
    pinnedRef.current = null;
    setHoverIndex(null);
    setPinned(null);
    setFocusIndex(0);
  }, [stats, metric]);

  useEffect(() => () => {
    if (hoverFrame.current) cancelAnimationFrame(hoverFrame.current);
    tipObserver.current?.disconnect();
  }, []);

  useEffect(() => {
    if (!hasActive) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeAll();
    }
    function onPointerDown(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Element && target.closest(".usage-chart-hit")) return;
      closeAll();
    }
    window.addEventListener("scroll", closeAll, true);
    window.addEventListener("resize", closeAll);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("scroll", closeAll, true);
      window.removeEventListener("resize", closeAll);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [hasActive]);

  useLayoutEffect(() => {
    const anchor = hoverAnchor.current ?? pinnedRef.current;
    if (anchor) placeTip(anchor);
  }, [hoverIndex, pinned]);

  function focusBar(index: number) {
    if (bars.length === 0) return;
    const next = Math.max(0, Math.min(bars.length - 1, index));
    setFocusIndex(next);
    const element = hitRefs.current[next];
    if (!element) return;
    element.focus();
    if (pinnedRef.current) {
      const rect = element.getBoundingClientRect();
      setPin({ index: next, x: rect.left + rect.width / 2, y: rect.top + 36 });
    }
  }

  function togglePin(index: number, rect: DOMRect) {
    setFocusIndex(index);
    setPin(pinnedRef.current?.index === index ? null : { index, x: rect.left + rect.width / 2, y: rect.top + 36 });
  }

  function onBarKeyDown(event: React.KeyboardEvent<SVGRectElement>, index: number) {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      focusBar(index + 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      focusBar(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusBar(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusBar(bars.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      togglePin(index, event.currentTarget.getBoundingClientRect());
    }
  }

  return (
    <div className="card usage-chart-card">
      <div className="usage-chart-head">
        <div className="usage-chart-title">
          调用趋势
          <InfoTip title="调用趋势" content={meta.tip} />
        </div>
        <span style={{ flex: 1 }} />
        <div className="usage-chart-legend">
          {meta.legend.map((item) => (
            <span key={item.label}>
              <i className="usage-legend-dot" style={{ background: item.color }} />
              {item.label}
            </span>
          ))}
        </div>
        <div className="tabs">
          {SERIES_METRICS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={metric === item.key ? "active" : ""}
              onClick={() => {
                closeAll();
                onMetricChange(item.key);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {emptyMessage ? (
        <div className="usage-chart-empty">{emptyMessage}</div>
      ) : (
        <>
          <div className="usage-chart-plot">
            <svg className="usage-chart-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`调用趋势：${metricLabel}`}>
              {ticks.map((value) => {
                const y = top + plotH - (value / axis.max) * plotH;
                return (
                  <g key={value}>
                    <line
                      x1={left}
                      x2={left + plotW}
                      y1={y}
                      y2={y}
                      stroke={value === 0 ? "var(--chart-grid-strong)" : "var(--chart-grid)"}
                      strokeWidth={1}
                      strokeDasharray={value === 0 ? undefined : "3 5"}
                    />
                    <text x={left - 8} y={y + 3.5} textAnchor="end" fontSize="10.5" fill="var(--chart-axis)">
                      {axisLabel(value, metric, currency)}
                    </text>
                  </g>
                );
              })}
              <g className="usage-chart-hits" onMouseLeave={clearHover}>
                {bars.map((bar, index) => (
                  <rect
                    key={bar.point.bucketStart}
                    ref={(node) => {
                      hitRefs.current[index] = node;
                    }}
                    className="usage-chart-hit"
                    x={left + slot * index}
                    y={top}
                    width={slot}
                    height={plotH}
                    fill="transparent"
                    tabIndex={focusIndex === index ? 0 : -1}
                    role="img"
                    aria-label={labels[index] ?? ""}
                    onMouseEnter={(event) => queueHover({ index, x: event.clientX, y: event.clientY })}
                    onMouseMove={(event) => queueHover({ index, x: event.clientX, y: event.clientY })}
                    onFocus={(event) => {
                      cancelPendingHover();
                      const rect = event.currentTarget.getBoundingClientRect();
                      const anchor = { index, x: rect.left + rect.width / 2, y: rect.top + 36 };
                      hoverAnchor.current = anchor;
                      hoverIndexRef.current = index;
                      setFocusIndex(index);
                      setHoverIndex(index);
                    }}
                    onKeyDown={(event) => onBarKeyDown(event, index)}
                    onClick={(event) => togglePin(index, event.currentTarget.getBoundingClientRect())}
                    onBlur={(event) => {
                      const next = event.relatedTarget;
                      if (next instanceof Element && next.closest(".usage-chart-hit")) return;
                      clearHover();
                    }}
                  />
                ))}
              </g>
              {[...labelIndices]
                .sort((a, b) => a - b)
                .map((index) => {
                  const anchor = bars.length === 1 ? "middle" : index === 0 ? "start" : index === bars.length - 1 ? "end" : "middle";
                  const x =
                    bars.length === 1
                      ? left + plotW / 2
                      : index === 0
                        ? left
                        : index === bars.length - 1
                          ? left + plotW
                          : left + slot * (index + 0.5);
                  return (
                    <text key={index} x={x} y={height - 9} textAnchor={anchor} fontSize="10.5" fill="var(--chart-axis)">
                      {fmtBucketLabel(bars[index].point.bucketStart, range.bucket)}
                    </text>
                  );
                })}
            </svg>
            <ChartBars
              key={chartKey}
              bars={bars}
              axisMax={axis.max}
              left={left}
              top={top}
              plotH={plotH}
              plotW={plotW}
              slot={slot}
              barW={barW}
              activeIndex={activeIndex}
              width={width}
              height={height}
              meanRatio={meanRatio}
            />
          </div>
          <div className="usage-chart-summary">
            <span>
              <em>峰值</em>
              <strong>{peakBar ? fmtBucketLabel(peakBar.point.bucketStart, range.bucket) : "—"}</strong>
              {peakBar ? ` · ${fmtMetricValue(peakBar.total, metric, currency)}` : ""}
            </span>
            <span>
              <em>均值 / 桶</em>
              <strong>{fmtMetricValue(averageTotal, metric, currency, true)}</strong>
            </span>
            <span>
              <em>非空桶</em>
              <strong>{nonEmptyBuckets} / {bars.length}</strong> {range.bucket === "hour" ? "小时" : "天"}
            </span>
          </div>
          {metric === "cost" && totals.costByCurrency.length > 1 && (
            <div className="hint" style={{ marginTop: 6 }}>
              含多币种：趋势未做汇率换算。
            </div>
          )}
          {activeBar &&
            createPortal(
              <div ref={tipWrapRef} className="usage-chart-tip-wrap">
                <div ref={tipRef} className="usage-chart-tip" role="tooltip">
                  <div className="usage-chart-tip-head">
                    <span className="usage-chart-tip-time">
                      {fmtBucketLabel(activeBar.point.bucketStart, range.bucket)}
                      {activeIsPeak && <em className="usage-chart-tip-peak">峰值</em>}
                    </span>
                    <span className="usage-chart-tip-metric">
                      {metricLabel}
                      {metricTotal > 0 ? ` · 占 ${activeShare.toFixed(1)}%` : ""}
                    </span>
                  </div>
                  <div className="usage-tip-rows">
                    {chartTipRows(activeBar, currency).map((row) => (
                      <div
                        key={row.label}
                        className={`usage-tip-row${row.sub ? " usage-tip-row-sub" : ""}${row.strong ? " usage-tip-row-strong" : ""}`}
                      >
                        <span className="usage-tip-label">
                          {row.color && <i className="usage-legend-dot" style={{ background: row.color }} />}
                          {row.label}
                        </span>
                        <span className="usage-tip-value">{row.value}</span>
                      </div>
                    ))}
                  </div>
                  {pinned && hoverIndex === null && <div className="usage-chart-tip-foot">已固定 · 点击空白处或按 Esc 取消</div>}
                </div>
              </div>,
              document.body,
            )}
        </>
      )}
    </div>
  );
}

function TopList({
  title,
  hint,
  rows,
  totalRequests,
  onViewAll,
}: {
  title: string;
  hint: string;
  rows: TopRow[];
  totalRequests: number;
  onViewAll: () => void;
}) {
  return (
    <div className="card card-pad usage-top-card">
      <div className="usage-rank-head">
        <div>
          <div className="usage-chart-title">{title}</div>
          <div className="hint" style={{ marginTop: 2 }}>{hint}</div>
        </div>
        <button type="button" className="btn ghost sm" onClick={onViewAll}>查看全部</button>
      </div>
      {rows.length === 0 ? (
        <div className="empty" style={{ padding: "26px 10px" }}>暂无数据</div>
      ) : (
        <div className="usage-rank-list">
          {rows.map((row, index) => {
            const pct = totalRequests > 0 ? Math.min(100, (row.metrics.requests / totalRequests) * 100) : 0;
            const content = (
              <>
                <span className="usage-rank-idx">{index + 1}</span>
                <span className="usage-rank-main">
                  <span className="usage-rank-name" title={row.title}>{row.title}</span>
                  <span className="usage-rank-sub" title={row.subtitle}>{row.subtitle}</span>
                  <span className="usage-rank-meta">
                    <RollingNumber value={row.metrics.requests} format={fmtCountInt} /> 次 · <RollingNumber value={row.metrics.totalTokens} format={fmtCountInt} /> Token ·{" "}
                    <CostRolling items={row.metrics.costByCurrency} />
                  </span>
                  <span className="usage-share-bar usage-rank-bar">
                    <i style={{ width: `${pct}%` }} />
                  </span>
                </span>
                <span className="usage-rank-pct">
                  <RollingNumber value={pct} format={fmtCountPercent} />
                </span>
              </>
            );
            return row.onPick ? (
              <button
                key={row.key}
                type="button"
                className="usage-rank-row"
                onClick={row.onPick}
                title="点击按此维度筛选"
              >
                {content}
              </button>
            ) : (
              <div key={row.key} className="usage-rank-row">
                {content}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function BreakdownTable({
  label,
  rows,
  totalRequests,
}: {
  label: string;
  rows: BreakdownRow[];
  totalRequests: number;
}) {
  if (rows.length === 0) {
    return (
      <div className="card card-pad">
        <div className="empty">当前筛选条件下暂无数据</div>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="usage-table-scroll">
        <div className="usage-table">
          <div className="usage-table-head">
            <div>{label}</div>
            <div>请求数</div>
            <div className="usage-th-tip">
              Token
              <InfoTip title="Token 口径" content={TOKEN_SCOPE_TIP} />
            </div>
            <div>成本</div>
            <div>平均耗时</div>
            <div>平均 TTFT</div>
            <div>最近调用</div>
            <div>占比</div>
          </div>
          {rows.map((row) => {
            const share = totalRequests > 0 ? Math.min(100, (row.metrics.requests / totalRequests) * 100) : 0;
            const costText = fmtCostList(row.metrics.costByCurrency);
            return (
              <div key={row.key} className="usage-table-row">
                <div className="usage-dim">
                  <div className="usage-cell-main" title={row.title}>{row.title}</div>
                  <div className="usage-cell-sub" title={row.subtitle}>{row.subtitle}</div>
                </div>
                <div>
                  <div className="usage-cell-main">{fmtInt(row.metrics.requests)}</div>
                  <div className="usage-cell-sub">
                    成功 {row.metrics.ok} · 失败 {row.metrics.error + row.metrics.cancelled}
                  </div>
                </div>
                <div>
                  <div className="usage-cell-main">{fmtInt(row.metrics.totalTokens)}</div>
                  <div className="usage-cell-sub">
                    入 {fmtInt(row.metrics.promptTokens)} · 出 {fmtInt(row.metrics.completionTokens)}
                  </div>
                  <div className="usage-cell-sub usage-cell-sub-wrap">
                    缓存 创建&nbsp;{fmtInt(row.metrics.cacheCreationTokens ?? 0)} · 读取&nbsp;{fmtInt(row.metrics.cacheReadTokens ?? 0)}
                  </div>
                </div>
                <div>
                  <div className="usage-cell-main usage-cost-cell" title={costText}>{costText}</div>
                  {row.metrics.unpricedRequests > 0 && (
                    <div className="usage-cell-sub">未计价 {row.metrics.unpricedRequests} 次</div>
                  )}
                </div>
                <div className="usage-cell-main">{fmtMs(row.metrics.avgDurationMs)}</div>
                <div className="usage-cell-main">{fmtMs(row.metrics.avgTtftMs)}</div>
                <div
                  className="usage-cell-main usage-time-cell"
                  title={row.metrics.lastTs !== null ? fmtFullDateTime(row.metrics.lastTs) : undefined}
                >
                  {row.metrics.lastTs !== null ? fmtShortDateTime(row.metrics.lastTs) : "—"}
                </div>
                <div className="usage-share" title={`占比 ${share.toFixed(1)}%`}>
                  <span className="usage-share-bar">
                    <i style={{ width: `${share}%` }} />
                  </span>
                  <span>{share.toFixed(1)}%</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function RecentTable({ rows, userMap }: { rows: UsageRecord[]; userMap: Map<string, UsageUserFacet> }) {
  if (rows.length === 0) {
    return (
      <div className="card card-pad">
        <div className="empty">当前筛选条件下暂无请求记录</div>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="usage-table-scroll">
        <div className="usage-recent-table">
          <div className="usage-recent-head">
            <div>时间</div>
            <div>用户</div>
            <div>模型</div>
            <div>路由</div>
            <div>状态</div>
            <div className="usage-th-tip">
              Token
              <InfoTip title="Token 口径" content={TOKEN_SCOPE_TIP} />
            </div>
            <div>成本</div>
            <div>耗时</div>
          </div>
          {rows.map((record) => {
            const user = record.accountId !== null ? userMap.get(record.accountId) : undefined;
            const tsMs = record.ts * 1000;
            const statusDetail =
              record.error ?? (record.httpStatus !== null ? `HTTP ${record.httpStatus}` : "");
            const costText =
              record.costMicros === null ? "—" : fmtMicros(record.costMicros, record.currency ?? "");
            return (
              <div key={record.id} className="usage-recent-row">
                <div className="usage-cell-main usage-time-cell" title={fmtFullDateTime(tsMs)}>
                  {fmtRecentTime(tsMs)}
                </div>
                <div>
                  <div className="usage-cell-main" title={record.accountId ?? undefined}>
                    {record.accountId ?? "未知用户"}
                  </div>
                  {user && (user.memberNameMasked || user.userUniqueId) && (
                    <div className="usage-cell-sub">
                      {[user.memberNameMasked, user.userUniqueId].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </div>
                <div>
                  <div
                    className="usage-cell-main"
                    title={record.upstreamModel ?? record.modelAlias ?? undefined}
                  >
                    {record.upstreamModel ?? record.modelAlias ?? "—"}
                  </div>
                  <div className="usage-cell-sub">
                    {record.providerName === null && record.upstreamModel === null
                      ? "未路由"
                      : record.stream === null
                        ? "—"
                        : record.stream
                          ? "流式"
                          : "非流式"}
                  </div>
                </div>
                <div>
                  <div className="usage-cell-main" title={record.providerName ?? undefined}>
                    {record.providerName ?? "未路由"}
                  </div>
                  <div className="usage-cell-sub" title={record.effort ? `effort ${record.effort}` : undefined}>
                    {record.effort
                      ? `effort ${record.effort}`
                      : record.targetId !== null
                        ? `Target #${record.targetId}`
                        : "—"}
                  </div>
                </div>
                <div>
                  <StatusBadge status={record.status} />
                  {statusDetail && (
                    <div className="usage-cell-sub" title={statusDetail}>
                      {statusDetail}
                    </div>
                  )}
                </div>
                <div>
                  <div className="usage-cell-main">
                    {record.totalTokens === null ? "—" : fmtInt(record.totalTokens)}
                  </div>
                  {record.totalTokens !== null && (
                    <>
                      <div className="usage-cell-sub">
                        入 {fmtInt(record.promptTokens ?? 0)} · 出 {fmtInt(record.completionTokens ?? 0)}
                      </div>
                      <div className="usage-cell-sub usage-cell-sub-wrap">
                        缓存 创建&nbsp;{fmtInt(record.cacheCreationTokens ?? 0)} · 读取&nbsp;{fmtInt(record.cacheReadTokens ?? 0)}
                      </div>
                    </>
                  )}
                </div>
                <div>
                  <div className="usage-cell-main usage-cost-cell">{costText}</div>
                  {record.pricePeriod && (
                    <div className={`usage-cell-sub usage-period-sub ${pricePeriodTone(record.pricePeriod)}`}>
                      {pricePeriodLabel(record.pricePeriod)}
                    </div>
                  )}
                </div>
                <div>
                  <div className="usage-cell-main">{fmtMs(record.durationMs)}</div>
                  <div className="usage-cell-sub">TTFT {fmtMs(record.ttftMs)}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function UsageView({ toast }: Props) {
  const [preset, setPreset] = useState<RangePreset>("7d");
  const [range, setRange] = useState<{ from: number | null; to: number | null }>(() => presetRange("7d"));
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [accountId, setAccountId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [status, setStatus] = useState("");
  const [pricePeriod, setPricePeriod] = useState<PricePeriod | "">("");
  const [recentLimit, setRecentLimit] = useState(50);
  const [dimension, setDimension] = useState<Dimension>("overall");
  const [seriesMetric, setSeriesMetric] = useState<SeriesMetric>("requests");
  const [data, setData] = useState<UsageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .usageStats({
        from: range.from ?? undefined,
        to: range.to ?? undefined,
        accountId: accountId || undefined,
        targetId: targetId ? Number(targetId) : undefined,
        status: status || undefined,
        pricePeriod: pricePeriod || undefined,
        tzOffset: new Date().getTimezoneOffset(),
        recent: recentLimit,
      })
      .then((result) => {
        if (!alive) return;
        setData(result);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError((e as Error).message);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [range, accountId, targetId, status, pricePeriod, recentLimit, reloadKey]);

  const userMap = useMemo(
    () => new Map((data?.facets.users ?? []).map((user) => [user.accountId, user] as const)),
    [data],
  );
  const facets: UsageFacets | null = data?.facets ?? null;

  function choosePreset(next: RangePreset) {
    if (next === "custom") {
      const now = Date.now();
      setPreset("custom");
      setCustomFrom(toInputValue(range.from ?? now - DAY));
      setCustomTo(toInputValue(range.to ?? now));
      return;
    }
    setPreset(next);
    setRange(presetRange(next));
  }

  function applyCustom() {
    const parsed = parseCustomRange(customFrom, customTo);
    if (parsed.error || !parsed.range) {
      toast(parsed.error ?? "请选择开始或结束时间", true);
      return;
    }
    setPreset("custom");
    setRange(parsed.range);
  }

  function pickUser(target: string | null) {
    if (!target) return;
    setAccountId(target);
    setDimension("user");
  }

  function pickTarget(target: number | null) {
    if (target === null) return;
    setTargetId(String(target));
    setDimension("target");
  }

  const totals = data?.totals;
  const currencies = totals?.costByCurrency ?? [];
  const rangeLabel = rangeLabelText(range.from, range.to);

  const topUsers: TopRow[] = topUserRows(data).map(({ accountId, ...row }) => ({
    ...row,
    onPick: accountId ? () => pickUser(accountId) : undefined,
  }));

  const topModels: TopRow[] = topModelRows(data).map(({ targetId, ...row }) => ({
    ...row,
    onPick: () => pickTarget(targetId),
  }));

  const breakdown = useMemo(() => buildBreakdown(data, dimension), [data, dimension]);

  const dimensionHint = dimensionHintText(data, dimension, breakdown.rows.length);

  return (
    <div className="fade-in usage-page">
      <div className="card card-pad usage-filters">
        <div className="row wrap usage-filter-row">
          <span className="usage-filter-label">时间段</span>
          <div className="chips">
            {RANGE_PRESETS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`chip${preset === item.key ? " active" : ""}`}
                onClick={() => choosePreset(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {preset === "custom" && (
            <div className="row wrap usage-custom-range">
              <label className="usage-custom-field">
                <span className="hint">从</span>
                <input
                  className="input usage-dt"
                  type="datetime-local"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  aria-label="开始时间"
                />
              </label>
              <label className="usage-custom-field">
                <span className="hint">至</span>
                <input
                  className="input usage-dt"
                  type="datetime-local"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  aria-label="结束时间"
                />
              </label>
              <button type="button" className="btn sm primary" onClick={applyCustom}>查询</button>
            </div>
          )}
        </div>
        <div className="row wrap usage-filter-row">
          <span className="usage-filter-label">筛选</span>
          <select
            className="input usage-select"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            aria-label="筛选用户"
          >
            <option value="">全部用户</option>
            {(facets?.users ?? []).map((user) => (
              <option key={user.accountId} value={user.accountId}>
                {user.memberNameMasked ? `${user.accountId} · ${user.memberNameMasked}` : user.accountId}
              </option>
            ))}
            {accountId && !(facets?.users ?? []).some((user) => user.accountId === accountId) && (
              <option value={accountId}>{accountId}</option>
            )}
          </select>
          <select
            className="input usage-select"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            aria-label="筛选模型（Target）"
          >
            <option value="">全部模型</option>
            {(facets?.targets ?? []).map((target) => (
              <option key={target.targetId} value={String(target.targetId)}>
                {targetFacetLabel(target)}
              </option>
            ))}
            {targetId && !(facets?.targets ?? []).some((target) => String(target.targetId) === targetId) && (
              <option value={targetId}>Target #{targetId}</option>
            )}
          </select>
          <select
            className="input usage-select"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="筛选状态"
          >
            <option value="">全部状态</option>
            <option value="ok">成功</option>
            <option value="error">错误</option>
            <option value="cancelled">已取消</option>
          </select>
          <select
            className="input usage-select"
            value={pricePeriod}
            onChange={(e) => setPricePeriod(e.target.value as PricePeriod | "")}
            aria-label="筛选计费时段"
          >
            <option value="">全部时段</option>
            <option value="peak">高峰时段</option>
            <option value="off_peak">低峰时段</option>
          </select>
          <span style={{ flex: 1 }} />
          <span className="hint usage-range-hint">
            {rangeLabel} · {data ? (data.range.bucket === "hour" ? "按小时聚合" : "按天聚合") : "—"} · {tzLabel()}
            {loading ? " · 更新中…" : ""}
          </span>
        </div>
      </div>

      {error && (
        <div className="card card-pad usage-error">
          <span>用量数据加载失败：{error}</span>
          <button type="button" className="btn sm" onClick={() => setReloadKey((value) => value + 1)}>重试</button>
        </div>
      )}

      {!data ? (
        <div className="empty">{loading ? "加载中…" : "暂无数据"}</div>
      ) : (
        totals && (
          <>
            <div className="usage-kpis">
              <KpiCard
                title="总请求数"
                value={<RollingNumber value={totals.requests} format={fmtCountInt} />}
                sub={`成功 ${fmtInt(totals.ok)} · 错误 ${fmtInt(totals.error)} · 取消 ${fmtInt(totals.cancelled)}`}
                tip="所选时间段与筛选条件下的请求总数，包含成功、错误与取消。"
              />
              <KpiCard
                title="成功率"
                value={
                  <RollingNumber
                    value={totals.requests > 0 ? totals.ok / totals.requests : null}
                    format={fmtCountRatio}
                  />
                }
                sub={`错误率 ${(totals.errorRate * 100).toFixed(1)}%`}
                tip="成功请求数 ÷ 总请求数；错误与取消均不计为成功，错误率 = 错误请求数 ÷ 总请求数。"
              />
              <KpiCard
                title="总 Token"
                value={<RollingNumber value={totals.totalTokens} format={fmtCountInt} />}
                sub={`入\u00A0${fmtInt(totals.promptTokens)} · 出\u00A0${fmtInt(totals.completionTokens)}`}
                tip={TOKEN_SCOPE_TIP}
              />
              <KpiCard
                title="缓存 Token"
                value={
                  <RollingNumber
                    value={(totals.cacheCreationTokens ?? 0) + (totals.cacheReadTokens ?? 0)}
                    format={fmtCountInt}
                  />
                }
                sub={`创建\u00A0${fmtInt(totals.cacheCreationTokens ?? 0)} · 读取\u00A0${fmtInt(totals.cacheReadTokens ?? 0)}`}
                tip="缓存 Token = 缓存创建 + 缓存读取，是输入 Token 的组成部分（缓存写入与缓存命中），已包含在总 Token 中，不额外叠加。"
              />
              <KpiCard
                title="总成本"
                tip="按已计价请求的 Token 分项成本（未缓存输入 / 缓存创建 / 缓存读取 / 输出）汇总，按币种分列、不做汇率换算；未计价请求不计入。"
                value={<CostRolling items={currencies} stacked={currencies.length > 1} />}
                sub={`已计价 ${fmtInt(totals.pricedRequests)} · 未计价 ${fmtInt(totals.unpricedRequests)}`}
              />
              <KpiCard
                title="平均耗时"
                value={<RollingNumber value={totals.avgDurationMs} format={fmtMs} />}
                sub={totals.maxDurationMs !== null ? `最长 ${fmtMs(totals.maxDurationMs)}` : "无耗时数据"}
                tip="有耗时记录的请求的平均耗时；最长耗时为所选范围内单次请求的最大耗时。"
              />
              <KpiCard
                title="平均 TTFT"
                value={<RollingNumber value={totals.avgTtftMs} format={fmtMs} />}
                sub="首 Token 延迟"
                tip="首 Token 延迟（Time To First Token）的平均值，仅统计有 TTFT 记录的请求。"
              />
            </div>

            <TrendChart stats={data} metric={seriesMetric} onMetricChange={setSeriesMetric} />

            <div className="usage-dim-head">
              <div className="section-title" style={{ margin: 0 }}>
                统计维度 <span className="hint">{dimensionHint}</span>
              </div>
              <div className="tabs">
                {DIMENSIONS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={dimension === item.key ? "active" : ""}
                    onClick={() => setDimension(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {dimension === "overall" ? (
              <div className="usage-top-grid">
                <TopList
                  title="用户 Top 5"
                  hint="按请求数排序 · 点击筛选"
                  rows={topUsers}
                  totalRequests={totals.requests}
                  onViewAll={() => setDimension("user")}
                />
                <TopList
                  title="模型 Top 5"
                  hint="Target 模型（Provider + 模型 + effort）· 按请求数排序 · 点击筛选"
                  rows={topModels}
                  totalRequests={totals.requests}
                  onViewAll={() => setDimension("target")}
                />
              </div>
            ) : (
              <BreakdownTable label={breakdown.label} rows={breakdown.rows} totalRequests={totals.requests} />
            )}

            <div className="usage-dim-head" style={{ marginTop: 20 }}>
              <div className="section-title" style={{ margin: 0 }}>
                最近请求 <span className="hint">按时间倒序 · 受当前时间段与筛选条件限制</span>
              </div>
              <span style={{ flex: 1 }} />
              <select
                className="input usage-select usage-select-sm"
                value={recentLimit}
                onChange={(e) => setRecentLimit(Number(e.target.value))}
                aria-label="最近请求条数"
              >
                {RECENT_LIMITS.map((limit) => (
                  <option key={limit} value={limit}>
                    最近 {limit} 条
                  </option>
                ))}
              </select>
            </div>
            <RecentTable rows={data.recent} userMap={userMap} />
          </>
        )
      )}
    </div>
  );
}
