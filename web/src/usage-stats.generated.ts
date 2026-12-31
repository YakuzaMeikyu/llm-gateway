export type UsageStatus = "ok" | "error" | "cancelled";
export type PricePeriod = "peak" | "off_peak";
export type UsageBucket = "hour" | "day";
export type UsageStatusFilter = "ok" | "error" | "cancelled";
export type UsagePricePeriodFilter = "peak" | "off_peak";

export interface UsageCurrencyCost {
  currency: string;
  costMicros: number;
  pricedRequests: number;
}

export interface UsageUserInfo {
  memberId: number | null;
  memberNameMasked: string | null;
  userUniqueId: string | null;
}

export interface UsageMetrics {
  requests: number;
  ok: number;
  error: number;
  cancelled: number;
  promptTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  completionTokens: number;
  totalTokens: number;
  costMicros: number;
  costByCurrency: UsageCurrencyCost[];
  pricedRequests: number;
  unpricedRequests: number;
  avgDurationMs: number | null;
  avgTtftMs: number | null;
  maxDurationMs: number | null;
  lastTs: number | null;
}

export interface UsageTotals extends UsageMetrics {
  errorRate: number;
}

export interface UsageUserRow extends UsageMetrics, UsageUserInfo {
  accountId: string | null;
}

export interface UsageTargetRow extends UsageMetrics {
  targetId: number | null;
  providerName: string | null;
  upstreamModel: string | null;
  effort: string | null;
  modelAlias: string | null;
}

export interface UsageUserTargetRow extends UsageMetrics, UsageUserInfo {
  accountId: string | null;
  targetId: number | null;
  providerName: string | null;
  upstreamModel: string | null;
  effort: string | null;
  modelAlias: string | null;
}

export interface UsageProviderRow extends UsageMetrics {
  providerName: string | null;
  upstreamModel: string | null;
}

export interface UsagePricePeriodRow extends UsageMetrics {
  pricePeriod: string | null;
}

export interface UsageSeriesPoint {
  bucketStart: number;
  requests: number;
  ok: number;
  error: number;
  cancelled: number;
  promptTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  completionTokens: number;
  totalTokens: number;
  costMicros: number;
}

export interface UsageUserFacet extends UsageUserInfo {
  accountId: string;
}

export interface UsageTargetFacet {
  targetId: number;
  providerName: string | null;
  upstreamModel: string | null;
  effort: string | null;
}

export interface UsageFacets {
  users: UsageUserFacet[];
  targets: UsageTargetFacet[];
  providers: string[];
  statuses: string[];
  pricePeriods: string[];
}

export interface UsageView {
  id: number;
  eventId: string;
  ts: number;
  minuteTs: number;
  accountId: string | null;
  modelAlias: string | null;
  providerName: string | null;
  upstreamModel: string | null;
  targetId: number | null;
  routingBucket: number | null;
  status: string;
  httpStatus: number | null;
  promptTokens: number | null;
  cacheCreationTokens: number | null;
  cacheReadTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  inputPricePerM: number | null;
  outputPricePerM: number | null;
  cacheCreationPricePerM: number | null;
  cacheReadPricePerM: number | null;
  pricePeriod: string | null;
  currency: string | null;
  priceVersion: string | null;
  costMicros: number | null;
  durationMs: number | null;
  ttftMs: number | null;
  error: string | null;
  endpoint: string | null;
  stream: boolean | null;
  createdAt: number;
}

export interface UsageRecord extends UsageView {
  effort: string | null;
}

export interface UsageStats {
  range: { from: number | null; to: number | null; bucket: UsageBucket; tzOffset: number };
  totals: UsageTotals;
  series: UsageSeriesPoint[];
  byUser: UsageUserRow[];
  byTarget: UsageTargetRow[];
  byUserTarget: UsageUserTargetRow[];
  byProvider: UsageProviderRow[];
  byPricePeriod: UsagePricePeriodRow[];
  recent: UsageRecord[];
  facets: UsageFacets;
}

export interface UsageStatsQuery {
  from?: number;
  to?: number;
  accountId?: string;
  targetId?: number;
  providerName?: string;
  status?: string;
  pricePeriod?: PricePeriod;
  bucket?: UsageBucket | "auto";
  tzOffset?: number;
  recent?: number;
}

export const USAGE_STATS_QUERY_FIELDS = ["from", "to", "accountId", "targetId", "providerName", "status", "pricePeriod", "bucket", "tzOffset", "recent"] as const;
export function buildUsageStatsSearchParams(query: UsageStatsQuery): URLSearchParams {
  const params = new URLSearchParams();
  for (const field of USAGE_STATS_QUERY_FIELDS) {
    const value = query[field];
    if (value === undefined || value === null || value === "") continue;
    params.set(field, String(value));
  }
  return params;
}
