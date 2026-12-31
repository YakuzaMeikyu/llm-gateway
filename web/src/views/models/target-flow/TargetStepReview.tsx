import type { PricingPresetView, ProviderView } from "../../../api";
import { ReviewGrid, modelCapabilitySummary } from "../shared";
import { lowCachePriceText, lowPriceText, peakCachePriceText, peakPriceText, presetLabel } from "./pricing";
import { scheduleReviewText } from "./schedule";
import type { Draft } from "./types";

export function TargetStepReview({
  modelName,
  providerReview,
  draft,
  selectedModel,
  selectedPreset,
  weightOk,
  previewTotal,
  draftShare,
}: {
  modelName: string;
  providerReview: string;
  draft: Draft;
  selectedModel: ProviderView["models"][number] | null;
  selectedPreset: PricingPresetView | null;
  weightOk: boolean;
  previewTotal: number;
  draftShare: number;
}) {
  return (
    <ReviewGrid
      items={[
        { label: "固定模型", value: modelName, mono: true },
        { label: "Provider", value: providerReview },
        { label: "上游模型", value: draft.upstreamModel.trim() || "未选择", mono: true },
        {
          label: "模型能力",
          value: selectedModel ? `${modelCapabilitySummary(selectedModel)} Tokens` : "未选择 / 未配置",
          wide: true,
        },
        { label: "effort", value: draft.effort, mono: true },
        { label: "状态", value: draft.enabled ? "启用" : "停用" },
        {
          label: "权重",
          value: weightOk
            ? `${Number(draft.weight)}${draft.enabled ? (previewTotal > 0 ? ` · 保存后占 ${draftShare}%` : " · 暂不分流") : " · 不参与分流"}`
            : draft.weight,
        },
        { label: "计费预设", value: selectedPreset ? presetLabel(selectedPreset) : "手动填写", wide: true },
        { label: "低峰输入价格", value: lowPriceText(draft.inputPrice) },
        { label: "低峰输出价格", value: lowPriceText(draft.outputPrice) },
        { label: "低峰缓存创建价格", value: lowCachePriceText(draft.cacheCreationPrice) },
        { label: "低峰缓存读取价格", value: lowCachePriceText(draft.cacheReadPrice) },
        ...(draft.scheduleEnabled
          ? [
              { label: "高峰输入价格", value: peakPriceText(draft.peakInputPrice) },
              { label: "高峰输出价格", value: peakPriceText(draft.peakOutputPrice) },
              { label: "高峰缓存创建价格", value: peakCachePriceText(draft, draft.peakCacheCreationPrice, draft.cacheCreationPrice) },
              { label: "高峰缓存读取价格", value: peakCachePriceText(draft, draft.peakCacheReadPrice, draft.cacheReadPrice) },
            ]
          : [{ label: "高峰时段价格", value: "未启用", wide: true }]),
        { label: "计费时段规则", value: scheduleReviewText(draft), wide: true },
        { label: "币种", value: draft.currency.trim() || "USD" },
        { label: "价格版本", value: draft.priceVersion.trim() || "未配置", wide: true },
      ]}
    />
  );
}
