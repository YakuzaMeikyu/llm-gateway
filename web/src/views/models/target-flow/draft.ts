import type { ProviderView, TargetView } from "../../../api";
import { emptyPricingDraft, priceToInput } from "./pricing.ts";
import { DEFAULT_UTC_OFFSET } from "./schedule.ts";
import type { Draft } from "./types";

export const WEIGHT_PRESETS = [10, 25, 50, 75, 100];

export function initialDraft(mode: "create" | "edit", target: TargetView | null, providers: ProviderView[]): Draft {
  if (mode === "edit" && target) {
    const schedule = target.peakSchedule;
    return {
      providerId: String(target.providerId),
      upstreamModel: target.upstreamModel,
      effort: target.effort,
      weight: String(target.weight),
      enabled: target.enabled,
      inputPrice: priceToInput(target.inputPricePerM),
      outputPrice: priceToInput(target.outputPricePerM),
      cacheCreationPrice: priceToInput(target.cacheCreationPricePerM),
      cacheReadPrice: priceToInput(target.cacheReadPricePerM),
      peakInputPrice: priceToInput(target.peakInputPricePerM),
      peakOutputPrice: priceToInput(target.peakOutputPricePerM),
      peakCacheCreationPrice: priceToInput(target.peakCacheCreationPricePerM),
      peakCacheReadPrice: priceToInput(target.peakCacheReadPricePerM),
      currency: target.currency || "USD",
      priceVersion: target.priceVersion ?? "",
      scheduleEnabled: schedule !== null,
      utcOffsetMinutes: schedule ? String(schedule.utcOffsetMinutes) : DEFAULT_UTC_OFFSET,
      weekdays: schedule ? [...schedule.weekdays] : [1, 2, 3, 4, 5],
      windows: schedule
        ? schedule.windows.map((window) => ({ start: window.start, end: window.end }))
        : [{ start: "09:00", end: "18:00" }],
      holidays: schedule ? schedule.holidays.join("\n") : "",
      autoHolidays: schedule?.autoHolidays === true,
      presetId: null,
      autoAppliedFor: null,
      pricingTouched: false,
    };
  }
  const firstProvider = providers[0];
  return {
    providerId: firstProvider ? String(firstProvider.id) : "",
    upstreamModel: firstProvider?.models[0]?.name ?? "",
    effort: "medium",
    weight: "50",
    enabled: true,
    ...emptyPricingDraft(),
  };
}

export function providerLabel(provider: ProviderView | undefined, fallback: string): string {
  return provider ? provider.displayName || provider.name : fallback;
}
