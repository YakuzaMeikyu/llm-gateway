export type UsageStatus = "ok" | "error" | "cancelled";
export type PricePeriod = "peak" | "off_peak";
export type UsageBucket = "hour" | "day";
export type UsageStatusFilter = "ok" | "error" | "cancelled";
export type UsagePricePeriodFilter = "peak" | "off_peak";

export interface UsageEvent {
  eventId: string;
  ts: number;
  accountId: string | null;
  modelAlias: string | null;
  providerName: string | null;
  upstreamModel: string | null;
  targetId: number | null;
  routingBucket: number | null;
  status: UsageStatus;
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
  pricePeriod: PricePeriod | null;
  currency: string | null;
  priceVersion: string | null;
  durationMs: number | null;
  ttftMs: number | null;
  error: string | null;
  endpoint: string | null;
  stream: boolean | null;
}

export interface NormalizedUsageEvent extends UsageEvent {
  costMicros: number | null;
}

export const USAGE_STATUSES = ["ok", "error", "cancelled"] as const;
export const PRICE_PERIODS = ["peak", "off_peak"] as const;
export const INTEGER_FIELDS = ["targetId", "routingBucket", "httpStatus", "promptTokens", "cacheCreationTokens", "cacheReadTokens", "completionTokens", "totalTokens", "durationMs", "ttftMs"] as const;
export const PRICE_FIELDS = ["inputPricePerM", "outputPricePerM", "cacheCreationPricePerM", "cacheReadPricePerM"] as const;
export const NUMERIC_FIELDS = ["targetId", "routingBucket", "httpStatus", "promptTokens", "cacheCreationTokens", "cacheReadTokens", "completionTokens", "totalTokens", "durationMs", "ttftMs", "inputPricePerM", "outputPricePerM", "cacheCreationPricePerM", "cacheReadPricePerM"] as const;
export const STRING_FIELDS = ["accountId", "modelAlias", "providerName", "upstreamModel", "currency", "priceVersion", "error", "endpoint"] as const;
