import { useEffect, useMemo, useState } from "react";
import {
  api,
  type CnHolidayCalendar,
  type PricingPresetView,
  type ProviderView,
  type TargetView,
} from "../../../api";
import { initialDraft } from "./draft.ts";
import {
  buildOffsetOptions,
  buildTargetPayload,
  buildWeightPreview,
  matchedPresetFor,
  presetHintText,
  providerReviewText,
  targetSteps,
  validateTargetStep,
} from "./model.ts";
import { emptyPricingDraft, modelKey, presetMatchesTarget, pricingFromPreset } from "./pricing.ts";
import { MAX_PEAK_WINDOWS, splitHolidayTokens } from "./schedule.ts";
import type { Draft, PeakWindowDraft } from "./types";

export interface TargetFlowOptions {
  mode: "create" | "edit";
  target: TargetView | null;
  targets: TargetView[];
  providers: ProviderView[];
  toast: (msg: string, err?: boolean) => void;
  onSaved: (message: string) => void | Promise<void>;
}

export function useTargetFlow({ mode, target, targets, providers, toast, onSaved }: TargetFlowOptions) {
  const isEdit = mode === "edit";
  const STEPS = targetSteps(isEdit);
  const [draft, setDraft] = useState<Draft>(() => initialDraft(mode, target, providers));
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [presets, setPresets] = useState<PricingPresetView[]>([]);
  const [presetsLoaded, setPresetsLoaded] = useState(false);
  const [presetsFailed, setPresetsFailed] = useState(false);
  const [holidayCalendar, setHolidayCalendar] = useState<CnHolidayCalendar | null>(null);
  const [holidayCalendarLoading, setHolidayCalendarLoading] = useState(false);
  const [holidayCalendarError, setHolidayCalendarError] = useState<string | null>(null);
  const selectedProvider = providers.find((p) => String(p.id) === draft.providerId);
  const selectedModel = selectedProvider?.models.find((m) => m.name === draft.upstreamModel) ?? null;
  const matchedPreset = matchedPresetFor(presets, draft.upstreamModel);
  const selectedPreset = draft.presetId ? (presets.find((preset) => preset.id === draft.presetId) ?? null) : null;
  const holidayTokens = splitHolidayTokens(draft.holidays);

  async function loadHolidayCalendar(refresh: boolean) {
    setHolidayCalendarLoading(true);
    setHolidayCalendarError(null);
    try {
      const result = await api.cnHolidays(refresh);
      setHolidayCalendar(result.calendar);
    } catch (e) {
      setHolidayCalendarError((e as Error).message || "中国法定节假日同步失败");
    } finally {
      setHolidayCalendarLoading(false);
    }
  }

  useEffect(() => {
    let alive = true;
    api
      .pricingPresets()
      .then((result) => {
        if (!alive) return;
        setPresets(result.items ?? []);
        setPresetsLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setPresets([]);
        setPresetsFailed(true);
        setPresetsLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    void loadHolidayCalendar(false);
  }, []);

  useEffect(() => {
    if (!draft.scheduleEnabled || !draft.autoHolidays || !holidayCalendar) return;
    const joined = holidayCalendar.dates.join("\n");
    setDraft((current) => {
      if (!current.scheduleEnabled || !current.autoHolidays || current.holidays === joined) return current;
      if (holidayCalendar.fallback && current.holidays.trim() !== "") return current;
      return { ...current, holidays: joined };
    });
  }, [draft.scheduleEnabled, draft.autoHolidays, holidayCalendar]);

  useEffect(() => {
    if (step !== 2 || isEdit || draft.pricingTouched || !presetsLoaded) return;
    const key = modelKey(draft.providerId, draft.upstreamModel);
    if (draft.autoAppliedFor === key) return;
    const match = presets.find((preset) => preset.model === draft.upstreamModel) ?? null;
    if (!match) return;
    setDraft((current) => ({
      ...current,
      ...pricingFromPreset(match),
      presetId: match.id,
      autoAppliedFor: key,
      pricingTouched: false,
    }));
  }, [step, isEdit, draft.pricingTouched, draft.autoAppliedFor, draft.providerId, draft.upstreamModel, presetsLoaded, presets]);

  useEffect(() => {
    if (!isEdit || !presetsLoaded || draft.pricingTouched || draft.presetId !== null || !target) return;
    if (draft.providerId !== String(target.providerId) || draft.upstreamModel !== target.upstreamModel) return;
    const match = presets.find((preset) => presetMatchesTarget(preset, target)) ?? null;
    if (!match) return;
    setDraft((current) =>
      current.presetId === null
        ? {
            ...current,
            presetId: match.id,
            autoHolidays: match.peakSchedule?.utcOffsetMinutes === 480 ? true : current.autoHolidays,
          }
        : current,
    );
  }, [isEdit, presetsLoaded, draft.pricingTouched, draft.presetId, draft.providerId, draft.upstreamModel, target, presets]);

  const offsetOptions = useMemo(() => buildOffsetOptions(draft.utcOffsetMinutes), [draft.utcOffsetMinutes]);

  function patch(partial: Partial<Draft>) {
    setDraft((cur) => ({ ...cur, ...partial }));
    setError(null);
  }

  function patchPricing(partial: Partial<Draft>) {
    setDraft((cur) => ({ ...cur, ...partial, presetId: null, pricingTouched: true }));
    setError(null);
  }

  function toggleAutoHolidays(checked: boolean) {
    if (checked && holidayCalendar) {
      setDraft((cur) => ({
        ...cur,
        autoHolidays: true,
        holidays: holidayCalendar.dates.join("\n"),
        presetId: null,
        pricingTouched: true,
      }));
      setError(null);
      return;
    }
    patchPricing({ autoHolidays: checked });
    if (checked) void loadHolidayCalendar(false);
  }

  function changeProvider(provider: ProviderView) {
    const upstreamModel = provider.models[0]?.name ?? "";
    if (!isEdit && !draft.pricingTouched) {
      setDraft((cur) => ({
        ...cur,
        providerId: String(provider.id),
        upstreamModel,
        ...emptyPricingDraft(),
      }));
      setError(null);
      return;
    }
    if (isEdit && selectedPreset && selectedPreset.model !== upstreamModel) {
      setDraft((cur) => ({ ...cur, providerId: String(provider.id), upstreamModel, presetId: null, pricingTouched: true }));
      setError(null);
      return;
    }
    patch({ providerId: String(provider.id), upstreamModel });
  }

  function changeUpstreamModel(upstreamModel: string) {
    if (!isEdit && !draft.pricingTouched) {
      setDraft((cur) => ({ ...cur, upstreamModel, ...emptyPricingDraft() }));
      setError(null);
      return;
    }
    if (isEdit && selectedPreset && selectedPreset.model !== upstreamModel) {
      setDraft((cur) => ({ ...cur, upstreamModel, presetId: null, pricingTouched: true }));
      setError(null);
      return;
    }
    patch({ upstreamModel });
  }

  function selectPreset(value: string) {
    const key = modelKey(draft.providerId, draft.upstreamModel);
    if (!value) {
      setDraft((cur) => ({ ...cur, presetId: null, autoAppliedFor: key, pricingTouched: true }));
      setError(null);
      return;
    }
    const preset = presets.find((item) => item.id === value);
    if (!preset) return;
    setDraft((cur) => ({
      ...cur,
      ...pricingFromPreset(preset),
      presetId: preset.id,
      autoAppliedFor: key,
      pricingTouched: false,
    }));
    setError(null);
  }

  function toggleWeekday(day: number) {
    const has = draft.weekdays.includes(day);
    const weekdays = has
      ? draft.weekdays.filter((value) => value !== day)
      : [...draft.weekdays, day].sort((a, b) => a - b);
    patchPricing({ weekdays });
  }

  function addWindow() {
    if (draft.windows.length >= MAX_PEAK_WINDOWS) return;
    patchPricing({ windows: [...draft.windows, { start: "", end: "" }] });
  }

  function removeWindow(index: number) {
    if (draft.windows.length <= 1) return;
    patchPricing({ windows: draft.windows.filter((_, i) => i !== index) });
  }

  function patchWindow(index: number, partial: Partial<PeakWindowDraft>) {
    patchPricing({ windows: draft.windows.map((window, i) => (i === index ? { ...window, ...partial } : window)) });
  }

  function goNext() {
    if (step < STEPS.length - 1) {
      const msg = validateTargetStep(step, draft, providers);
      if (msg) {
        setError(msg);
        return;
      }
      setError(null);
      const next = step + 1;
      setStep(next);
      setMaxStep((m) => Math.max(m, next));
      return;
    }
    void submit();
  }

  async function submit() {
    for (let i = 0; i < 3; i += 1) {
      const msg = validateTargetStep(i, draft, providers);
      if (msg) {
        setStep(i);
        setError(msg);
        return;
      }
    }
    const body = buildTargetPayload(draft);
    setBusy(true);
    setError(null);
    try {
      if (!isEdit) {
        await api.createTarget(body);
        await onSaved("Target 已添加");
        return;
      }
      if (!target) throw new Error("Target 不存在或已被删除");
      await api.updateTarget(target.id, body);
      await onSaved("Target 已更新");
    } catch (e) {
      const message = (e as Error).message;
      setError(message);
      toast(message, true);
    } finally {
      setBusy(false);
    }
  }

  const { weightOk, previewTotal, draftShare, previewSegments, showPreviewBar, draftActive } = buildWeightPreview(
    draft,
    targets,
    providers,
    isEdit,
    target?.id ?? null,
  );

  const providerReview = providerReviewText(selectedProvider);

  const presetHint = presetHintText({
    presetsLoaded,
    presetsFailed,
    presets,
    matchedPreset,
    selectedPreset,
    upstreamModel: draft.upstreamModel,
  });

  return {
    isEdit,
    STEPS,
    draft,
    step,
    maxStep,
    error,
    busy,
    presets,
    holidayCalendar,
    holidayCalendarLoading,
    holidayCalendarError,
    selectedProvider,
    selectedModel,
    matchedPreset,
    selectedPreset,
    holidayTokens,
    offsetOptions,
    presetHint,
    providerReview,
    weightOk,
    previewTotal,
    draftShare,
    previewSegments,
    showPreviewBar,
    draftActive,
    setStep,
    setError,
    patch,
    patchPricing,
    toggleAutoHolidays,
    changeProvider,
    changeUpstreamModel,
    selectPreset,
    toggleWeekday,
    addWindow,
    removeWindow,
    patchWindow,
    loadHolidayCalendar,
    goNext,
  };
}
