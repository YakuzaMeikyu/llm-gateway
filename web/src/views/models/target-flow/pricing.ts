import type { PeakSchedule, PeakWindow, PricingPresetView, TargetView } from "../../../api";
import { defaultScheduleDraft, scheduleDraftFromPreset } from "./schedule.ts";
import type { Draft, PricingDraft } from "./types";

export function emptyPricingDraft(): PricingDraft {
  return {
    inputPrice: "",
    outputPrice: "",
    cacheCreationPrice: "",
    cacheReadPrice: "",
    peakInputPrice: "",
    peakOutputPrice: "",
    peakCacheCreationPrice: "",
    peakCacheReadPrice: "",
    ...defaultScheduleDraft(),
    currency: "USD",
    priceVersion: "",
    presetId: null,
    autoAppliedFor: null,
    pricingTouched: false,
  };
}

export function priceToInput(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

export function pricingFromPreset(preset: PricingPresetView): Partial<Draft> {
  return {
    inputPrice: priceToInput(preset.inputPricePerM),
    outputPrice: priceToInput(preset.outputPricePerM),
    cacheCreationPrice: priceToInput(preset.cacheCreationPricePerM),
    cacheReadPrice: priceToInput(preset.cacheReadPricePerM),
    peakInputPrice: priceToInput(preset.peakInputPricePerM),
    peakOutputPrice: priceToInput(preset.peakOutputPricePerM),
    peakCacheCreationPrice: priceToInput(preset.peakCacheCreationPricePerM),
    peakCacheReadPrice: priceToInput(preset.peakCacheReadPricePerM),
    ...scheduleDraftFromPreset(preset.peakSchedule),
    currency: preset.currency || "USD",
    priceVersion: preset.priceVersion ?? "",
  };
}

export function presetLabel(preset: PricingPresetView): string {
  return `${preset.providerDisplayName || preset.providerName} · ${preset.model}（${preset.currency}）`;
}

export function modelKey(providerId: string, upstreamModel: string): string {
  return `${providerId}:${upstreamModel}`;
}

function sameNumberList(a: number[], b: number[]): boolean {
  const left = [...new Set(a)].sort((x, y) => x - y);
  const right = [...new Set(b)].sort((x, y) => x - y);
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameStringList(a: string[], b: string[]): boolean {
  const left = [...new Set(a)].sort();
  const right = [...new Set(b)].sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameWindows(a: PeakWindow[], b: PeakWindow[]): boolean {
  const keyOf = (window: PeakWindow) => `${window.start}-${window.end}`;
  const left = a.map(keyOf).sort();
  const right = b.map(keyOf).sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameSchedule(a: PeakSchedule | null, b: PeakSchedule | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.utcOffsetMinutes === b.utcOffsetMinutes &&
    sameNumberList(a.weekdays, b.weekdays) &&
    sameWindows(a.windows, b.windows) &&
    (a.autoHolidays === true || b.autoHolidays === true || sameStringList(a.holidays, b.holidays))
  );
}

export function presetMatchesTarget(preset: PricingPresetView, target: TargetView): boolean {
  if (preset.model !== target.upstreamModel) return false;
  if (
    preset.inputPricePerM !== target.inputPricePerM ||
    preset.outputPricePerM !== target.outputPricePerM ||
    preset.cacheCreationPricePerM !== target.cacheCreationPricePerM ||
    preset.cacheReadPricePerM !== target.cacheReadPricePerM ||
    preset.peakInputPricePerM !== target.peakInputPricePerM ||
    preset.peakOutputPricePerM !== target.peakOutputPricePerM ||
    preset.peakCacheCreationPricePerM !== target.peakCacheCreationPricePerM ||
    preset.peakCacheReadPricePerM !== target.peakCacheReadPricePerM
  ) {
    return false;
  }
  if ((preset.currency || "USD") !== (target.currency || "USD")) return false;
  if ((preset.priceVersion ?? "") !== (target.priceVersion ?? "")) return false;
  return sameSchedule(preset.peakSchedule, target.peakSchedule);
}

export function parsePrice(raw: string): { value: number | null; ok: boolean } {
  const s = raw.trim();
  if (!s) return { value: null, ok: true };
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return { value: null, ok: false };
  return { value: n, ok: true };
}

export function lowPriceText(raw: string): string {
  return raw.trim() ? `${raw.trim()} / 百万 token` : "未配置";
}

export function lowCachePriceText(raw: string): string {
  return raw.trim() ? `${raw.trim()} / 百万 token` : "按低峰输入价格计费";
}

export function peakPriceText(raw: string): string {
  return raw.trim() ? `${raw.trim()} / 百万 token` : "沿用低峰价格";
}

export function peakCachePriceText(draft: Draft, raw: string, baseRaw: string): string {
  if (raw.trim()) return `${raw.trim()} / 百万 token`;
  if (baseRaw.trim()) return `沿用低峰缓存价格（${baseRaw.trim()}）`;
  if (draft.peakInputPrice.trim()) return `按高峰输入价格（${draft.peakInputPrice.trim()}）计费`;
  if (draft.inputPrice.trim()) return `按低峰输入价格（${draft.inputPrice.trim()}）计费`;
  return "未配置";
}
