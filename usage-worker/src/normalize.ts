import {
  INTEGER_FIELDS,
  NUMERIC_FIELDS,
  PRICE_FIELDS,
  PRICE_PERIODS,
  STRING_FIELDS,
  USAGE_STATUSES,
} from "./usage-event.generated.js";
import type { NormalizedUsageEvent, PricePeriod, UsageStatus } from "./usage-event.generated.js";
import { computeCostMicros } from "./pricing.generated.js";

export type { NormalizedUsageEvent, PricePeriod, UsageStatus } from "./usage-event.generated.js";
export { computeCostMicros } from "./pricing.generated.js";

type IntegerField = (typeof INTEGER_FIELDS)[number];
type PriceField = (typeof PRICE_FIELDS)[number];
type StringField = (typeof STRING_FIELDS)[number];

export type NormalizeResult =
  | { ok: true; event: NormalizedUsageEvent }
  | { ok: false; reason: string };

export type EnvelopeParseResult =
  | { ok: true; fields: Record<string, unknown> }
  | { ok: false; reason: string };

export interface AckDecision {
  ack: boolean;
  retry: boolean;
}

const ENVELOPE_KEYS = ["event", "data", "payload"] as const;

const NUMERIC_FIELD_KEYS = new Set<string>([...NUMERIC_FIELDS, "ts"]);

const VALID_STATUSES: ReadonlySet<string> = new Set(USAGE_STATUSES);

const VALID_PRICE_PERIODS: ReadonlySet<string> = new Set(PRICE_PERIODS);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function toPricePeriod(value: unknown): PricePeriod | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return VALID_PRICE_PERIODS.has(trimmed) ? (trimmed as PricePeriod) : null;
}

function toNonNegativeInteger(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function toNonNegativeFinite(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function coerceDirectFields(fields: Record<string, unknown>): Record<string, unknown> {
  const coerced: Record<string, unknown> = { ...fields };
  for (const key of NUMERIC_FIELD_KEYS) {
    const value = fields[key];
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed === "") continue;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) coerced[key] = parsed;
  }
  if (typeof fields.stream === "string") {
    const normalized = fields.stream.trim().toLowerCase();
    if (normalized === "true") coerced.stream = true;
    if (normalized === "false") coerced.stream = false;
  }
  return coerced;
}

function parseEnvelopeValue(value: unknown): EnvelopeParseResult {
  if (typeof value !== "string") return { ok: false, reason: "invalid-envelope" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  if (!isRecord(parsed)) return { ok: false, reason: "invalid-payload" };
  return { ok: true, fields: parsed };
}

export function parseEnvelope(fields: Record<string, unknown>): EnvelopeParseResult {
  if (!isRecord(fields)) return { ok: false, reason: "invalid-fields" };
  for (const key of ENVELOPE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      return parseEnvelopeValue(fields[key]);
    }
  }
  return { ok: true, fields: coerceDirectFields(fields) };
}

export function normalizeEvent(
  raw: Record<string, unknown>,
  nowMs: number = Date.now(),
): NormalizeResult {
  if (!isRecord(raw)) return { ok: false, reason: "invalid-payload" };
  const eventId = typeof raw.eventId === "string" ? raw.eventId.trim() : "";
  if (eventId === "") return { ok: false, reason: "missing-event-id" };
  if (typeof raw.status !== "string" || !VALID_STATUSES.has(raw.status)) {
    return { ok: false, reason: "invalid-status" };
  }
  const ts =
    typeof raw.ts === "number" && Number.isFinite(raw.ts) && raw.ts > 0 ? raw.ts : nowMs;
  const integers = Object.fromEntries(
    INTEGER_FIELDS.map((field) => [field, toNonNegativeInteger(raw[field])]),
  ) as Record<IntegerField, number | null>;
  const prices = Object.fromEntries(
    PRICE_FIELDS.map((field) => [field, toNonNegativeFinite(raw[field])]),
  ) as Record<PriceField, number | null>;
  const strings = Object.fromEntries(
    STRING_FIELDS.map((field) => [field, toTrimmedString(raw[field])]),
  ) as Record<StringField, string | null>;
  const event: NormalizedUsageEvent = {
    eventId,
    ts,
    accountId: strings.accountId,
    modelAlias: strings.modelAlias,
    providerName: strings.providerName,
    upstreamModel: strings.upstreamModel,
    targetId: integers.targetId,
    routingBucket: integers.routingBucket,
    status: raw.status as UsageStatus,
    httpStatus: integers.httpStatus,
    promptTokens: integers.promptTokens,
    cacheCreationTokens: integers.cacheCreationTokens,
    cacheReadTokens: integers.cacheReadTokens,
    completionTokens: integers.completionTokens,
    totalTokens: integers.totalTokens,
    inputPricePerM: prices.inputPricePerM,
    outputPricePerM: prices.outputPricePerM,
    cacheCreationPricePerM: prices.cacheCreationPricePerM,
    cacheReadPricePerM: prices.cacheReadPricePerM,
    pricePeriod: toPricePeriod(raw.pricePeriod),
    currency: strings.currency,
    priceVersion: strings.priceVersion,
    durationMs: integers.durationMs,
    ttftMs: integers.ttftMs,
    error: strings.error,
    endpoint: strings.endpoint,
    stream: typeof raw.stream === "boolean" ? raw.stream : null,
    costMicros: computeCostMicros(
      integers.promptTokens,
      integers.completionTokens,
      prices.inputPricePerM,
      prices.outputPricePerM,
      integers.cacheCreationTokens,
      integers.cacheReadTokens,
      prices.cacheCreationPricePerM,
      prices.cacheReadPricePerM,
    ),
  };
  return { ok: true, event };
}

export function normalizeFields(
  fields: Record<string, unknown>,
  nowMs: number = Date.now(),
): NormalizeResult {
  const envelope = parseEnvelope(fields);
  if (!envelope.ok) return envelope;
  return normalizeEvent(envelope.fields, nowMs);
}

export function isSuccessStatus(status: number | null | undefined): boolean {
  return typeof status === "number" && Number.isFinite(status) && status >= 200 && status < 300;
}

export function ackDecision(status: number | null | undefined): AckDecision {
  if (isSuccessStatus(status)) return { ack: true, retry: false };
  return { ack: false, retry: true };
}
