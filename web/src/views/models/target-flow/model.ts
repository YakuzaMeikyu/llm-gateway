import { EFFORT_LEVELS, type PricingPresetView, type ProviderView, type TargetInput, type TargetView } from "../../../api.ts";
import { utcOffsetLabel } from "../labels.ts";
import { providerLabel } from "./draft.ts";
import { parsePrice } from "./pricing.ts";
import { MAX_PEAK_WINDOWS, UTC_OFFSET_OPTIONS, buildPeakSchedule, validateSchedule } from "./schedule.ts";
import type { Draft, PreviewSegment } from "./types.ts";

export interface TargetStep {
  label: string;
}

export interface WeightPreview {
  weightOk: boolean;
  othersTotal: number;
  previewTotal: number;
  draftShare: number;
  draftActive: boolean;
  previewSegments: PreviewSegment[];
  showPreviewBar: boolean;
}

export interface PresetHintInput {
  presetsLoaded: boolean;
  presetsFailed: boolean;
  presets: PricingPresetView[];
  matchedPreset: PricingPresetView | null;
  selectedPreset: PricingPresetView | null;
  upstreamModel: string;
}

export function targetSteps(isEdit: boolean): TargetStep[] {
  return [
    { label: "上游模型" },
    { label: "分流权重" },
    { label: "价格与计量" },
    { label: isEdit ? "确认修改" : "确认添加" },
  ];
}

export function matchedPresetFor(presets: PricingPresetView[], upstreamModel: string): PricingPresetView | null {
  return presets.find((preset) => preset.model === upstreamModel) ?? null;
}

export function validateTargetStep(index: number, draft: Draft, providers: ProviderView[]): string | null {
  if (index === 0) {
    const providerId = Number(draft.providerId);
    if (!draft.providerId || !Number.isInteger(providerId) || providerId <= 0) return "请选择 Provider";
    const selectedProvider = providers.find((provider) => String(provider.id) === draft.providerId);
    if (!selectedProvider) return "请选择有效的 Provider";
    if (selectedProvider.models.length === 0) return "该 Provider 尚未配置模型能力，请先在 Provider 中添加模型";
    const upstreamModel = draft.upstreamModel.trim();
    if (!upstreamModel) return "请选择 upstreamModel";
    if (!selectedProvider.models.some((model) => model.name === upstreamModel)) {
      return "请选择该 Provider 已配置模型能力中的模型";
    }
    if (!EFFORT_LEVELS.includes(draft.effort)) return "请选择 effort";
    return null;
  }
  if (index === 1) {
    const weight = Number(draft.weight);
    if (!draft.weight.trim() || !Number.isInteger(weight) || weight < 0 || weight > 1000000) {
      return "权重必须是 0–1000000 的整数";
    }
    return null;
  }
  if (index === 2) {
    if (
      !parsePrice(draft.inputPrice).ok ||
      !parsePrice(draft.outputPrice).ok ||
      !parsePrice(draft.cacheCreationPrice).ok ||
      !parsePrice(draft.cacheReadPrice).ok
    ) {
      return "低峰价格必须是非负数字，留空表示未配置";
    }
    if (
      draft.scheduleEnabled &&
      (!parsePrice(draft.peakInputPrice).ok ||
        !parsePrice(draft.peakOutputPrice).ok ||
        !parsePrice(draft.peakCacheCreationPrice).ok ||
        !parsePrice(draft.peakCacheReadPrice).ok)
    ) {
      return "高峰价格必须是非负数字，留空沿用低峰价格";
    }
    if ((draft.currency.trim() || "USD").length > 8) return "币种最长 8 个字符";
    if (draft.priceVersion.trim().length > 64) return "priceVersion 最长 64 个字符";
    return validateSchedule(draft);
  }
  return null;
}

export function buildTargetPayload(draft: Draft): TargetInput {
  const providerId = Number(draft.providerId);
  const inPrice = parsePrice(draft.inputPrice);
  const outPrice = parsePrice(draft.outputPrice);
  const cacheCreationPrice = parsePrice(draft.cacheCreationPrice);
  const cacheReadPrice = parsePrice(draft.cacheReadPrice);
  const peakInPrice = parsePrice(draft.peakInputPrice);
  const peakOutPrice = parsePrice(draft.peakOutputPrice);
  const peakCacheCreationPrice = parsePrice(draft.peakCacheCreationPrice);
  const peakCacheReadPrice = parsePrice(draft.peakCacheReadPrice);
  const peakSchedule = buildPeakSchedule(draft);
  return {
    providerId,
    upstreamModel: draft.upstreamModel.trim(),
    effort: draft.effort,
    weight: Number(draft.weight),
    enabled: draft.enabled,
    inputPricePerM: inPrice.value,
    outputPricePerM: outPrice.value,
    cacheCreationPricePerM: cacheCreationPrice.value,
    cacheReadPricePerM: cacheReadPrice.value,
    peakInputPricePerM: peakSchedule ? peakInPrice.value : null,
    peakOutputPricePerM: peakSchedule ? peakOutPrice.value : null,
    peakCacheCreationPricePerM: peakSchedule ? peakCacheCreationPrice.value : null,
    peakCacheReadPricePerM: peakSchedule ? peakCacheReadPrice.value : null,
    peakSchedule,
    currency: draft.currency.trim() || "USD",
    priceVersion: draft.priceVersion.trim(),
  };
}

export function buildOffsetOptions(value: string): Array<{ value: string; label: string }> {
  if (UTC_OFFSET_OPTIONS.some((option) => option.value === value)) return UTC_OFFSET_OPTIONS;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return UTC_OFFSET_OPTIONS;
  return [...UTC_OFFSET_OPTIONS, { value, label: `${utcOffsetLabel(numeric)}（当前）` }].sort(
    (a, b) => Number(a.value) - Number(b.value),
  );
}

export function buildWeightPreview(
  draft: Draft,
  targets: TargetView[],
  providers: ProviderView[],
  isEdit: boolean,
  targetId: number | null,
): WeightPreview {
  const selectedProvider = providers.find((provider) => String(provider.id) === draft.providerId);
  const weightNumber = Number(draft.weight);
  const weightOk =
    draft.weight.trim() !== "" && Number.isInteger(weightNumber) && weightNumber >= 0 && weightNumber <= 1000000;
  const draftWeight = weightOk ? weightNumber : 0;
  const otherTargets = targets.filter((target) => !(isEdit && targetId !== null && target.id === targetId));
  const enabledOthers = otherTargets.filter((target) => target.enabled);
  const othersTotal = enabledOthers.reduce((sum, target) => sum + target.weight, 0);
  const draftActive = draft.enabled && weightOk;
  const previewTotal = othersTotal + (draftActive ? draftWeight : 0);
  const draftShare = previewTotal > 0 ? Math.round((draftWeight / previewTotal) * 100) : 0;
  const previewSegments: PreviewSegment[] = enabledOthers.map((target, index) => ({
    key: `target-${target.id}`,
    label: providerLabel(
      providers.find((provider) => provider.id === target.providerId),
      target.providerName,
    ),
    model: target.upstreamModel,
    effort: target.effort,
    weight: target.weight,
    share: previewTotal > 0 ? Math.round((target.weight / previewTotal) * 100) : 0,
    tone: index % 4,
    isSelf: false,
  }));
  if (draftActive) {
    previewSegments.push({
      key: "draft",
      label: selectedProvider ? providerLabel(selectedProvider, "") : "本次 Target",
      model: draft.upstreamModel.trim() || "待选择模型",
      effort: draft.effort,
      weight: draftWeight,
      share: previewTotal > 0 ? draftShare : 0,
      tone: previewSegments.length % 4,
      isSelf: true,
    });
  }
  return {
    weightOk,
    othersTotal,
    previewTotal,
    draftShare,
    draftActive,
    previewSegments,
    showPreviewBar: previewTotal > 0 && previewSegments.some((segment) => segment.weight > 0),
  };
}

export function providerReviewText(provider: ProviderView | undefined): string {
  return provider ? `${providerLabel(provider, provider.name)} · ${provider.name}` : "未选择";
}

export function presetHintText(input: PresetHintInput): string {
  const { presetsLoaded, presetsFailed, presets, matchedPreset, selectedPreset, upstreamModel } = input;
  if (!presetsLoaded) return "正在加载计费预设…";
  if (presetsFailed) return "计费预设加载失败，已切换为手动填写；可直接填写下方价格与规则。";
  if (presets.length === 0) return "暂无可用计费预设，请手动填写下方价格与规则。";
  if (matchedPreset) {
    return selectedPreset?.id === matchedPreset.id
      ? `已套用与当前上游模型匹配的预设「${matchedPreset.displayName}」；手动修改任一价格或规则后将切换为「手动填写」。`
      : `当前上游模型 ${upstreamModel || "—"} 匹配预设「${matchedPreset.displayName}」，可在上方选择套用。`;
  }
  return `当前上游模型 ${upstreamModel || "—"} 没有匹配的计费预设，可手动填写价格或选择其他预设。`;
}
