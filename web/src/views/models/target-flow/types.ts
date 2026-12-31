import type { EffortLevel } from "../../../api";

export interface PeakWindowDraft {
  start: string;
  end: string;
}

export interface PeakScheduleDraft {
  scheduleEnabled: boolean;
  utcOffsetMinutes: string;
  weekdays: number[];
  windows: PeakWindowDraft[];
  holidays: string;
  autoHolidays: boolean;
}

export interface PricingDraft extends PeakScheduleDraft {
  inputPrice: string;
  outputPrice: string;
  cacheCreationPrice: string;
  cacheReadPrice: string;
  peakInputPrice: string;
  peakOutputPrice: string;
  peakCacheCreationPrice: string;
  peakCacheReadPrice: string;
  currency: string;
  priceVersion: string;
  presetId: string | null;
  autoAppliedFor: string | null;
  pricingTouched: boolean;
}

export interface Draft extends PricingDraft {
  providerId: string;
  upstreamModel: string;
  effort: EffortLevel;
  weight: string;
  enabled: boolean;
}

export interface PreviewSegment {
  key: string;
  label: string;
  model: string;
  effort: string;
  weight: number;
  share: number;
  tone: number;
  isSelf: boolean;
}
