import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type {
  PeakSchedule,
  PricingPresetView,
  ProviderView,
  TargetView,
} from "../src/api.ts";
import { inputModalitiesLabel, modalityLabel, modelCapabilitySummary, scheduleSummary, utcOffsetLabel, weekdaysLabel, windowsLabel } from "../src/views/models/labels.ts";
import { WEIGHT_PRESETS, initialDraft, providerLabel } from "../src/views/models/target-flow/draft.ts";
import {
  buildTargetPayload,
  buildOffsetOptions,
  buildWeightPreview,
  matchedPresetFor,
  presetHintText,
  providerReviewText,
  targetSteps,
  validateTargetStep,
} from "../src/views/models/target-flow/model.ts";
import {
  emptyPricingDraft,
  lowCachePriceText,
  lowPriceText,
  modelKey,
  parsePrice,
  peakCachePriceText,
  peakPriceText,
  presetLabel,
  presetMatchesTarget,
  priceToInput,
  pricingFromPreset,
} from "../src/views/models/target-flow/pricing.ts";
import {
  DEFAULT_UTC_OFFSET,
  MAX_HOLIDAYS,
  MAX_PEAK_WINDOWS,
  UTC_OFFSET_MAX,
  UTC_OFFSET_MIN,
  UTC_OFFSET_OPTIONS,
  buildPeakSchedule,
  defaultScheduleDraft,
  formatSyncTime,
  scheduleDraftFromPreset,
  scheduleReviewText,
  splitHolidayTokens,
  validateSchedule,
} from "../src/views/models/target-flow/schedule.ts";
import type { Draft } from "../src/views/models/target-flow/types.ts";

function provider(overrides: Partial<ProviderView> = {}): ProviderView {
  return {
    id: 1,
    name: "provider-a",
    displayName: "Provider A",
    baseUrl: "http://example.test",
    models: [{ name: "gpt-test", input: ["text"], contextWindow: 128000, maxTokens: 4096 }],
    enabled: true,
    hasApiKey: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function target(overrides: Partial<TargetView> = {}): TargetView {
  return {
    id: 10,
    providerId: 1,
    providerName: "provider-a",
    upstreamModel: "gpt-test",
    effort: "high",
    weight: 75,
    enabled: true,
    inputPricePerM: 1.5,
    outputPricePerM: 2.5,
    cacheCreationPricePerM: 0.5,
    cacheReadPricePerM: 0.25,
    peakInputPricePerM: 3,
    peakOutputPricePerM: 5,
    peakCacheCreationPricePerM: 1,
    peakCacheReadPricePerM: 0.5,
    peakSchedule: {
      utcOffsetMinutes: 480,
      weekdays: [1, 2, 3, 4, 5],
      windows: [{ start: "09:00", end: "18:00" }],
      holidays: ["2026-01-01", "2026-10-01"],
      autoHolidays: true,
    },
    currency: "CNY",
    priceVersion: "2026-01",
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

function draftOf(overrides: Partial<Draft> = {}): Draft {
  return {
    providerId: "1",
    upstreamModel: "gpt-test",
    effort: "medium",
    weight: "50",
    enabled: true,
    inputPrice: "1",
    outputPrice: "2",
    cacheCreationPrice: "0.5",
    cacheReadPrice: "0.1",
    peakInputPrice: "2",
    peakOutputPrice: "4",
    peakCacheCreationPrice: "1",
    peakCacheReadPrice: "0.2",
    currency: "USD",
    priceVersion: "v1",
    presetId: null,
    autoAppliedFor: null,
    pricingTouched: false,
    scheduleEnabled: false,
    utcOffsetMinutes: DEFAULT_UTC_OFFSET,
    weekdays: [1, 2, 3, 4, 5],
    windows: [{ start: "09:00", end: "18:00" }],
    holidays: "",
    autoHolidays: true,
    ...overrides,
  };
}

function scheduleOf(overrides: Partial<PeakSchedule> = {}): PeakSchedule {
  return {
    utcOffsetMinutes: 480,
    weekdays: [1, 2, 3, 4, 5],
    windows: [{ start: "09:00", end: "18:00" }],
    holidays: ["2026-01-01"],
    autoHolidays: true,
    ...overrides,
  };
}

function presetOf(overrides: Partial<PricingPresetView> = {}): PricingPresetView {
  return {
    id: "preset-1",
    providerName: "provider-a",
    providerDisplayName: "Provider A",
    model: "gpt-test",
    displayName: "GPT 测试预设",
    currency: "USD",
    inputPricePerM: 1,
    outputPricePerM: 2,
    cacheCreationPricePerM: 0.5,
    cacheReadPricePerM: 0.1,
    peakInputPricePerM: 2,
    peakOutputPricePerM: 4,
    peakCacheCreationPricePerM: 1,
    peakCacheReadPricePerM: 0.2,
    peakSchedule: scheduleOf(),
    priceVersion: "v1",
    note: "test preset",
    sourceUrl: "https://example.test/pricing",
    ...overrides,
  };
}

test("模型标签与能力摘要格式化稳定", () => {
  assert.equal(utcOffsetLabel(480), "UTC+08:00");
  assert.equal(utcOffsetLabel(-300), "UTC-05:00");
  assert.equal(utcOffsetLabel(0), "UTC+00:00");
  assert.equal(weekdaysLabel([]), "未选择星期");
  assert.equal(weekdaysLabel([5, 1, 3, 2, 4]), "周一至周五");
  assert.equal(weekdaysLabel([1, 2, 3, 4, 5, 6]), "周一至周六");
  assert.equal(weekdaysLabel([0, 1, 2, 3, 4, 5, 6]), "周一至周日");
  assert.equal(weekdaysLabel([0, 3, 1]), "周一、周三、周日");
  assert.equal(windowsLabel([]), "未配置时间段");
  assert.equal(windowsLabel([{ start: " 18:00 ", end: " 20:00" }, { start: "09:00", end: "12:00" }]), "09:00–12:00、18:00–20:00");

  const auto = scheduleSummary(scheduleOf({ autoHolidays: true, holidays: ["2026-01-01", "2026-10-01"] }));
  assert.ok(auto.includes("UTC+08:00 · 周一至周五 · 09:00–18:00"));
  assert.ok(auto.includes("节假日自动同步中国法定节假日（2 天）"));
  const manual = scheduleSummary(scheduleOf({ autoHolidays: false, holidays: ["2026-01-01"] }));
  assert.ok(manual.endsWith("节假日 1 天"));
  const none = scheduleSummary(scheduleOf({ autoHolidays: false, holidays: [] }));
  assert.ok(none.endsWith("无节假日"));

  assert.equal(modalityLabel("text"), "文本");
  assert.equal(modalityLabel("image"), "图片");
  assert.equal(modalityLabel("audio"), "audio");
  assert.equal(inputModalitiesLabel([]), "—");
  assert.equal(inputModalitiesLabel(["text", "image", "audio"]), "文本 / 图片 / audio");
  assert.equal(
    modelCapabilitySummary({ input: ["text", "image"], contextWindow: 200000, maxTokens: 8192 }),
    "输入 文本 / 图片 · 上下文 200000 · 最大输出 8192",
  );
});

test("initialDraft 新建使用首个 Provider 模型并默认关闭高峰时段", () => {
  const created = initialDraft("create", null, [provider(), provider({ id: 2, name: "provider-b" })]);
  assert.equal(created.providerId, "1");
  assert.equal(created.upstreamModel, "gpt-test");
  assert.equal(created.effort, "medium");
  assert.equal(created.weight, "50");
  assert.equal(created.enabled, true);
  assert.equal(created.inputPrice, "");
  assert.equal(created.scheduleEnabled, false);
  assert.equal(created.utcOffsetMinutes, "480");
  assert.deepEqual(created.weekdays, [1, 2, 3, 4, 5]);
  assert.deepEqual(created.windows, [{ start: "09:00", end: "18:00" }]);
  assert.equal(created.holidays, "");
  assert.equal(created.autoHolidays, true);
  assert.equal(created.currency, "USD");
  assert.equal(created.priceVersion, "");
  assert.equal(created.presetId, null);
  assert.equal(created.autoAppliedFor, null);
  assert.equal(created.pricingTouched, false);

  const empty = initialDraft("create", null, []);
  assert.equal(empty.providerId, "");
  assert.equal(empty.upstreamModel, "");
  const noModels = initialDraft("create", null, [provider({ models: [] })]);
  assert.equal(noModels.providerId, "1");
  assert.equal(noModels.upstreamModel, "");
  const fallback = initialDraft("edit", null, [provider()]);
  assert.equal(fallback.providerId, "1");
});

test("initialDraft 编辑模式复制 Target 价格与高峰时段且不共享引用", () => {
  const source = target();
  const edited = initialDraft("edit", source, [provider()]);
  assert.equal(edited.providerId, "1");
  assert.equal(edited.upstreamModel, "gpt-test");
  assert.equal(edited.effort, "high");
  assert.equal(edited.weight, "75");
  assert.equal(edited.enabled, true);
  assert.equal(edited.inputPrice, "1.5");
  assert.equal(edited.outputPrice, "2.5");
  assert.equal(edited.cacheCreationPrice, "0.5");
  assert.equal(edited.cacheReadPrice, "0.25");
  assert.equal(edited.peakInputPrice, "3");
  assert.equal(edited.peakOutputPrice, "5");
  assert.equal(edited.peakCacheCreationPrice, "1");
  assert.equal(edited.peakCacheReadPrice, "0.5");
  assert.equal(edited.currency, "CNY");
  assert.equal(edited.priceVersion, "2026-01");
  assert.equal(edited.scheduleEnabled, true);
  assert.equal(edited.utcOffsetMinutes, "480");
  assert.deepEqual(edited.weekdays, [1, 2, 3, 4, 5]);
  assert.deepEqual(edited.windows, [{ start: "09:00", end: "18:00" }]);
  assert.equal(edited.holidays, "2026-01-01\n2026-10-01");
  assert.equal(edited.autoHolidays, true);
  assert.equal(edited.presetId, null);
  assert.equal(edited.autoAppliedFor, null);
  assert.equal(edited.pricingTouched, false);

  edited.weekdays.push(6);
  (edited.windows as Array<{ start: string; end: string }>)[0].start = "10:00";
  assert.deepEqual(source.peakSchedule?.weekdays, [1, 2, 3, 4, 5]);
  assert.equal(source.peakSchedule?.windows[0].start, "09:00");

  const noSchedule = initialDraft("edit", target({ peakSchedule: null, currency: "", priceVersion: "" }), [provider()]);
  assert.equal(noSchedule.scheduleEnabled, false);
  assert.equal(noSchedule.utcOffsetMinutes, "480");
  assert.deepEqual(noSchedule.weekdays, [1, 2, 3, 4, 5]);
  assert.deepEqual(noSchedule.windows, [{ start: "09:00", end: "18:00" }]);
  assert.equal(noSchedule.holidays, "");
  assert.equal(noSchedule.autoHolidays, false);
  assert.equal(noSchedule.currency, "USD");
  assert.equal(noSchedule.priceVersion, "");

  const autoOff = initialDraft(
    "edit",
    target({ peakSchedule: scheduleOf({ autoHolidays: false, holidays: [] }), inputPricePerM: null }),
    [provider()],
  );
  assert.equal(autoOff.autoHolidays, false);
  assert.equal(autoOff.holidays, "");
  assert.equal(autoOff.inputPrice, "");
  assert.deepEqual(WEIGHT_PRESETS, [10, 25, 50, 75, 100]);
  assert.equal(providerLabel(provider(), "fallback"), "Provider A");
  assert.equal(providerLabel(provider({ displayName: "" }), "fallback"), "provider-a");
  assert.equal(providerLabel(undefined, "fallback"), "fallback");
});

test("高峰时段草稿默认值、预设映射与时间格式化", () => {
  assert.deepEqual(defaultScheduleDraft(), {
    scheduleEnabled: false,
    utcOffsetMinutes: "480",
    weekdays: [1, 2, 3, 4, 5],
    windows: [{ start: "09:00", end: "18:00" }],
    holidays: "",
    autoHolidays: true,
  });
  assert.deepEqual(scheduleDraftFromPreset(null), defaultScheduleDraft());
  const source = scheduleOf({ utcOffsetMinutes: 540, weekdays: [0, 6], windows: [{ start: "10:00", end: "12:00" }], holidays: ["2026-01-01"], autoHolidays: false });
  const mapped = scheduleDraftFromPreset(source);
  assert.equal(mapped.scheduleEnabled, true);
  assert.equal(mapped.utcOffsetMinutes, "540");
  assert.deepEqual(mapped.weekdays, [0, 6]);
  assert.deepEqual(mapped.windows, [{ start: "10:00", end: "12:00" }]);
  assert.equal(mapped.holidays, "2026-01-01");
  assert.equal(mapped.autoHolidays, false);
  mapped.weekdays.push(1);
  mapped.windows[0].start = "11:00";
  assert.deepEqual(source.weekdays, [0, 6]);
  assert.equal(source.windows[0].start, "10:00");
  const beijing = scheduleDraftFromPreset(scheduleOf({ utcOffsetMinutes: 480 }));
  assert.equal(beijing.autoHolidays, true);

  assert.equal(UTC_OFFSET_OPTIONS.length, (UTC_OFFSET_MAX - UTC_OFFSET_MIN) / 15 + 1);
  assert.equal(UTC_OFFSET_OPTIONS[0].value, "-720");
  assert.equal(UTC_OFFSET_OPTIONS[UTC_OFFSET_OPTIONS.length - 1].value, "840");
  assert.ok(UTC_OFFSET_OPTIONS.find((option) => option.value === "480")?.label.includes("北京时间"));
  assert.ok(UTC_OFFSET_OPTIONS.find((option) => option.value === "0")?.label.includes("UTC"));
  const xian = new Date(2026, 0, 2, 3, 4, 5).getTime();
  assert.equal(formatSyncTime(xian), "2026-01-02 03:04");
  assert.equal(formatSyncTime(Number.NaN), "未知时间");
});

test("validateSchedule 覆盖时区、星期、时间段与节假日边界", () => {
  const disabled = draftOf({ scheduleEnabled: false, utcOffsetMinutes: "bad", weekdays: [], windows: [], holidays: "bad" });
  assert.equal(validateSchedule(disabled), null);

  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, utcOffsetMinutes: "900" })), "请选择有效的高峰时段时区（UTC-12:00 至 UTC+14:00）");
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, utcOffsetMinutes: "-721" })), "请选择有效的高峰时段时区（UTC-12:00 至 UTC+14:00）");
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, utcOffsetMinutes: "1.5" })), "请选择有效的高峰时段时区（UTC-12:00 至 UTC+14:00）");
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, utcOffsetMinutes: "abc" })), "请选择有效的高峰时段时区（UTC-12:00 至 UTC+14:00）");
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, weekdays: [] })), "请至少选择一个高峰时段星期");
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, weekdays: [7, -1] })), "请至少选择一个高峰时段星期");
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, windows: [] })), "请至少配置一个高峰时间段");
  assert.equal(
    validateSchedule(draftOf({ scheduleEnabled: true, windows: Array.from({ length: MAX_PEAK_WINDOWS + 1 }, () => ({ start: "09:00", end: "10:00" })) })),
    `高峰时间段最多 ${MAX_PEAK_WINDOWS} 个`,
  );
  assert.equal(
    validateSchedule(draftOf({ scheduleEnabled: true, windows: [{ start: "9:00", end: "10:00" }] })),
    "高峰时间段 1 的开始时间格式不正确（需为 HH:MM，00:00–23:59）",
  );
  assert.equal(
    validateSchedule(draftOf({ scheduleEnabled: true, windows: [{ start: "24:00", end: "24:00" }] })),
    "高峰时间段 1 的开始时间格式不正确（需为 HH:MM，00:00–23:59）",
  );
  assert.equal(
    validateSchedule(draftOf({ scheduleEnabled: true, windows: [{ start: "09:00", end: "24:01" }] })),
    "高峰时间段 1 的结束时间格式不正确（需为 HH:MM，00:01–24:00）",
  );
  assert.equal(
    validateSchedule(draftOf({ scheduleEnabled: true, windows: [{ start: "18:00", end: "09:00" }] })),
    "高峰时间段 1 的结束时间必须晚于开始时间",
  );
  assert.equal(
    validateSchedule(draftOf({ scheduleEnabled: true, windows: [{ start: "09:00", end: "09:00" }] })),
    "高峰时间段 1 的结束时间必须晚于开始时间",
  );
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, windows: [{ start: "00:00", end: "24:00" }] })), null);

  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, holidays: "2026-2-1" })), "节假日：「2026-2-1」不是合法的 YYYY-MM-DD 日期");
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, holidays: "2026-02-30" })), "节假日：「2026-02-30」不是合法的 YYYY-MM-DD 日期");
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, holidays: "2026-02-29" })), "节假日：「2026-02-29」不是合法的 YYYY-MM-DD 日期");
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, holidays: "2024-02-29" })), null);
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, holidays: "2026-01-01，2026-01-01" })), "节假日：日期「2026-01-01」重复");

  const tooMany: string[] = [];
  const start = Date.UTC(2024, 0, 1);
  for (let index = 0; index <= MAX_HOLIDAYS; index += 1) {
    const date = new Date(start + index * 86400000);
    tooMany.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`);
  }
  assert.equal(validateSchedule(draftOf({ scheduleEnabled: true, holidays: tooMany.join("\n") })), `节假日：最多 ${MAX_HOLIDAYS} 天`);
});

test("splitHolidayTokens 与 buildPeakSchedule 归一化节假日、星期与时间段", () => {
  assert.deepEqual(splitHolidayTokens(" 2026-01-01, 2026-01-02，2026-01-03;2026-01-04；2026-01-05\n2026-01-06 "), [
    "2026-01-01",
    "2026-01-02",
    "2026-01-03",
    "2026-01-04",
    "2026-01-05",
    "2026-01-06",
  ]);
  assert.deepEqual(splitHolidayTokens(" , ; "), []);

  assert.equal(buildPeakSchedule(draftOf({ scheduleEnabled: false })), null);
  const built = buildPeakSchedule(draftOf({
    scheduleEnabled: true,
    utcOffsetMinutes: "480",
    weekdays: [5, 1, 3, 1, 5],
    windows: [
      { start: " 18:00 ", end: " 20:00" },
      { start: "09:00", end: "12:00" },
    ],
    holidays: "2026-10-01 2026-01-01\n2026-05-01",
    autoHolidays: true,
  }));
  assert.deepEqual(built, {
    utcOffsetMinutes: 480,
    weekdays: [1, 3, 5],
    windows: [
      { start: "09:00", end: "12:00" },
      { start: "18:00", end: "20:00" },
    ],
    holidays: ["2026-01-01", "2026-05-01", "2026-10-01"],
    autoHolidays: true,
  });
  const manual = buildPeakSchedule(draftOf({ scheduleEnabled: true, autoHolidays: false, holidays: "" }));
  assert.equal(manual !== null && "autoHolidays" in manual, false);
});

test("scheduleReviewText 展示时段、节假日与无效时区回退", () => {
  assert.equal(scheduleReviewText(draftOf({ scheduleEnabled: false })), "未启用（全时段按低峰价格）");
  assert.equal(
    scheduleReviewText(draftOf({
      scheduleEnabled: true,
      utcOffsetMinutes: "480",
      weekdays: [1, 2, 3, 4, 5],
      windows: [{ start: "09:00", end: "18:00" }],
      holidays: "2026-01-01\n2026-01-02",
      autoHolidays: true,
    })),
    "UTC+08:00 · 周一至周五 · 09:00–18:00 · 自动同步中国法定节假日 2 天",
  );
  assert.equal(
    scheduleReviewText(draftOf({
      scheduleEnabled: true,
      utcOffsetMinutes: "0",
      weekdays: [0],
      windows: [{ start: "10:00", end: "11:00" }],
      holidays: "2026-01-01",
      autoHolidays: false,
    })),
    "UTC+00:00 · 周日 · 10:00–11:00 · 节假日 1 天",
  );
  assert.equal(
    scheduleReviewText(draftOf({
      scheduleEnabled: true,
      utcOffsetMinutes: "0",
      weekdays: [1],
      windows: [{ start: "10:00", end: "11:00" }],
      holidays: "",
      autoHolidays: false,
    })),
    "UTC+00:00 · 周一 · 10:00–11:00 · 无节假日",
  );
  assert.equal(
    scheduleReviewText(draftOf({
      scheduleEnabled: true,
      utcOffsetMinutes: "abc",
      weekdays: [1],
      windows: [{ start: "10:00", end: "11:00" }],
      autoHolidays: false,
    })),
    "UTC · 周一 · 10:00–11:00 · 无节假日",
  );
});

test("pricing 辅助函数映射预设、比较 Target 与生成价格文案", () => {
  assert.deepEqual(emptyPricingDraft(), {
    inputPrice: "",
    outputPrice: "",
    cacheCreationPrice: "",
    cacheReadPrice: "",
    peakInputPrice: "",
    peakOutputPrice: "",
    peakCacheCreationPrice: "",
    peakCacheReadPrice: "",
    scheduleEnabled: false,
    utcOffsetMinutes: "480",
    weekdays: [1, 2, 3, 4, 5],
    windows: [{ start: "09:00", end: "18:00" }],
    holidays: "",
    autoHolidays: true,
    currency: "USD",
    priceVersion: "",
    presetId: null,
    autoAppliedFor: null,
    pricingTouched: false,
  });
  assert.equal(priceToInput(null), "");
  assert.equal(priceToInput(undefined), "");
  assert.equal(priceToInput(0), "0");
  assert.equal(priceToInput(1.25), "1.25");

  const preset = presetOf();
  const mapped = pricingFromPreset(preset);
  assert.equal(mapped.inputPrice, "1");
  assert.equal(mapped.outputPrice, "2");
  assert.equal(mapped.cacheCreationPrice, "0.5");
  assert.equal(mapped.cacheReadPrice, "0.1");
  assert.equal(mapped.peakInputPrice, "2");
  assert.equal(mapped.peakOutputPrice, "4");
  assert.equal(mapped.peakCacheCreationPrice, "1");
  assert.equal(mapped.peakCacheReadPrice, "0.2");
  assert.equal(mapped.scheduleEnabled, true);
  assert.equal(mapped.currency, "USD");
  assert.equal(mapped.priceVersion, "v1");
  const emptyPreset = presetOf({
    inputPricePerM: null,
    outputPricePerM: null,
    currency: "",
    priceVersion: "",
    peakSchedule: null,
  });
  const emptyMapped = pricingFromPreset(emptyPreset);
  assert.equal(emptyMapped.inputPrice, "");
  assert.equal(emptyMapped.currency, "USD");
  assert.equal(emptyMapped.priceVersion, "");
  assert.equal(emptyMapped.scheduleEnabled, false);

  assert.equal(presetLabel(preset), "Provider A · gpt-test（USD）");
  assert.equal(presetLabel(presetOf({ providerDisplayName: "" })), "provider-a · gpt-test（USD）");
  assert.equal(modelKey("1", "gpt-test"), "1:gpt-test");

  const priced = (overrides: Partial<TargetView> = {}) =>
    target({
      inputPricePerM: 1,
      outputPricePerM: 2,
      cacheCreationPricePerM: 0.5,
      cacheReadPricePerM: 0.1,
      peakInputPricePerM: 2,
      peakOutputPricePerM: 4,
      peakCacheCreationPricePerM: 1,
      peakCacheReadPricePerM: 0.2,
      currency: "USD",
      priceVersion: "v1",
      peakSchedule: scheduleOf(),
      ...overrides,
    });
  const matchingTarget = priced();
  const matchingPreset = presetOf({ peakSchedule: scheduleOf() });
  assert.equal(presetMatchesTarget(matchingPreset, matchingTarget), true);
  assert.equal(presetMatchesTarget(presetOf({ model: "other", peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ inputPricePerM: 99, peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ outputPricePerM: 99, peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ cacheCreationPricePerM: 99, peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ cacheReadPricePerM: 99, peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ peakInputPricePerM: 99, peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ peakOutputPricePerM: 99, peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ peakCacheCreationPricePerM: 99, peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ peakCacheReadPricePerM: 99, peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ currency: "CNY", peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ priceVersion: "v2", peakSchedule: scheduleOf() }), matchingTarget), false);
  assert.equal(presetMatchesTarget(presetOf({ currency: "", priceVersion: "", peakSchedule: null }), priced({ currency: "USD", priceVersion: "", peakSchedule: null })), true);
  assert.equal(presetMatchesTarget(presetOf({ peakSchedule: scheduleOf() }), priced({ peakSchedule: null })), false);

  const reordered = scheduleOf({ weekdays: [5, 4, 3, 2, 1, 1], windows: [{ start: "18:00", end: "09:00" }], holidays: ["2026-01-01"], autoHolidays: false });
  const base = scheduleOf({ weekdays: [1, 2, 3, 4, 5], windows: [{ start: "18:00", end: "09:00" }], holidays: ["2026-01-01"], autoHolidays: false });
  assert.equal(presetMatchesTarget(presetOf({ peakSchedule: base }), priced({ peakSchedule: reordered })), true);
  assert.equal(presetMatchesTarget(
    presetOf({ peakSchedule: scheduleOf({ utcOffsetMinutes: 0, autoHolidays: false, holidays: [] }) }),
    priced({ peakSchedule: scheduleOf({ autoHolidays: false, holidays: [] }) }),
  ), false);
  assert.equal(presetMatchesTarget(
    presetOf({ peakSchedule: scheduleOf({ autoHolidays: true, holidays: [] }) }),
    priced({ peakSchedule: scheduleOf({ autoHolidays: false, holidays: ["2026-01-01", "2026-12-31"] }) }),
  ), true);
  assert.equal(presetMatchesTarget(
    presetOf({ peakSchedule: scheduleOf({ autoHolidays: false, holidays: ["2026-01-01", "2026-12-31"] }) }),
    priced({ peakSchedule: scheduleOf({ autoHolidays: false, holidays: ["2026-12-31", "2026-01-01", "2026-01-01"] }) }),
  ), true);

  assert.deepEqual(parsePrice(""), { value: null, ok: true });
  assert.deepEqual(parsePrice("   "), { value: null, ok: true });
  assert.deepEqual(parsePrice("0"), { value: 0, ok: true });
  assert.deepEqual(parsePrice(" 1.5 "), { value: 1.5, ok: true });
  assert.deepEqual(parsePrice("1e3"), { value: 1000, ok: true });
  assert.deepEqual(parsePrice("-1"), { value: null, ok: false });
  assert.deepEqual(parsePrice("abc"), { value: null, ok: false });
  assert.deepEqual(parsePrice("Infinity"), { value: null, ok: false });

  assert.equal(lowPriceText(" 1 "), "1 / 百万 token");
  assert.equal(lowPriceText(""), "未配置");
  assert.equal(lowCachePriceText("0.5"), "0.5 / 百万 token");
  assert.equal(lowCachePriceText("  "), "按低峰输入价格计费");
  assert.equal(peakPriceText("2"), "2 / 百万 token");
  assert.equal(peakPriceText(""), "沿用低峰价格");
  assert.equal(peakCachePriceText(draftOf(), "1", "0.5"), "1 / 百万 token");
  assert.equal(peakCachePriceText(draftOf(), "", "0.5"), "沿用低峰缓存价格（0.5）");
  assert.equal(peakCachePriceText(draftOf({ peakInputPrice: "2", cacheCreationPrice: "" }), "", ""), "按高峰输入价格（2）计费");
  assert.equal(peakCachePriceText(draftOf({ peakInputPrice: "", inputPrice: "1" }), "", ""), "按低峰输入价格（1）计费");
  assert.equal(peakCachePriceText(draftOf({ peakInputPrice: "", inputPrice: "" }), "", ""), "未配置");
});

test("targetSteps 与 validateTargetStep 逐步校验向导输入", () => {
  assert.deepEqual(targetSteps(false).map((step) => step.label), ["上游模型", "分流权重", "价格与计量", "确认添加"]);
  assert.deepEqual(targetSteps(true).map((step) => step.label), ["上游模型", "分流权重", "价格与计量", "确认修改"]);

  const providers = [provider(), provider({ id: 2, name: "provider-empty", models: [] })];
  assert.equal(validateTargetStep(0, draftOf({ providerId: "" }), providers), "请选择 Provider");
  assert.equal(validateTargetStep(0, draftOf({ providerId: "0" }), providers), "请选择 Provider");
  assert.equal(validateTargetStep(0, draftOf({ providerId: "abc" }), providers), "请选择 Provider");
  assert.equal(validateTargetStep(0, draftOf({ providerId: "1.5" }), providers), "请选择 Provider");
  assert.equal(validateTargetStep(0, draftOf({ providerId: "9" }), providers), "请选择有效的 Provider");
  assert.equal(validateTargetStep(0, draftOf({ providerId: "2", upstreamModel: "" }), providers), "该 Provider 尚未配置模型能力，请先在 Provider 中添加模型");
  assert.equal(validateTargetStep(0, draftOf({ upstreamModel: "  " }), providers), "请选择 upstreamModel");
  assert.equal(validateTargetStep(0, draftOf({ upstreamModel: "missing" }), providers), "请选择该 Provider 已配置模型能力中的模型");
  assert.equal(validateTargetStep(0, draftOf({ effort: "bogus" as never }), providers), "请选择 effort");
  assert.equal(validateTargetStep(0, draftOf({ upstreamModel: " gpt-test " }), providers), null);

  assert.equal(validateTargetStep(1, draftOf({ weight: "" }), providers), "权重必须是 0–1000000 的整数");
  assert.equal(validateTargetStep(1, draftOf({ weight: "  " }), providers), "权重必须是 0–1000000 的整数");
  assert.equal(validateTargetStep(1, draftOf({ weight: "-1" }), providers), "权重必须是 0–1000000 的整数");
  assert.equal(validateTargetStep(1, draftOf({ weight: "1.5" }), providers), "权重必须是 0–1000000 的整数");
  assert.equal(validateTargetStep(1, draftOf({ weight: "1000001" }), providers), "权重必须是 0–1000000 的整数");
  assert.equal(validateTargetStep(1, draftOf({ weight: "abc" }), providers), "权重必须是 0–1000000 的整数");
  assert.equal(validateTargetStep(1, draftOf({ weight: "0" }), providers), null);
  assert.equal(validateTargetStep(1, draftOf({ weight: "1000000" }), providers), null);

  for (const field of ["inputPrice", "outputPrice", "cacheCreationPrice", "cacheReadPrice"]) {
    assert.equal(validateTargetStep(2, draftOf({ [field]: "-1" } as Partial<Draft>), providers), "低峰价格必须是非负数字，留空表示未配置");
  }
  assert.equal(validateTargetStep(2, draftOf({ scheduleEnabled: false, peakInputPrice: "-1" }), providers), null);
  for (const field of ["peakInputPrice", "peakOutputPrice", "peakCacheCreationPrice", "peakCacheReadPrice"]) {
    assert.equal(
      validateTargetStep(2, draftOf({ scheduleEnabled: true, [field]: "bad" } as Partial<Draft>), providers),
      "高峰价格必须是非负数字，留空沿用低峰价格",
    );
  }
  assert.equal(validateTargetStep(2, draftOf({ currency: "123456789" }), providers), "币种最长 8 个字符");
  assert.equal(validateTargetStep(2, draftOf({ currency: "12345678" }), providers), null);
  assert.equal(validateTargetStep(2, draftOf({ currency: "" }), providers), null);
  assert.equal(validateTargetStep(2, draftOf({ priceVersion: "x".repeat(65) }), providers), "priceVersion 最长 64 个字符");
  assert.equal(validateTargetStep(2, draftOf({ priceVersion: "x".repeat(64) }), providers), null);
  assert.equal(validateTargetStep(2, draftOf({ scheduleEnabled: true, weekdays: [] }), providers), "请至少选择一个高峰时段星期");
  assert.equal(validateTargetStep(2, draftOf({ scheduleEnabled: true, windows: [{ start: "10:00", end: "09:00" }] }), providers), "高峰时间段 1 的结束时间必须晚于开始时间");
  assert.equal(validateTargetStep(2, draftOf({ scheduleEnabled: true }), providers), null);
  assert.equal(validateTargetStep(3, draftOf({ weight: "bad" }), providers), null);
});

test("buildTargetPayload 生成提交体并处理空价格与高峰字段", () => {
  const basic = buildTargetPayload(draftOf({
    providerId: "2",
    upstreamModel: "  gpt-test  ",
    weight: "75",
    inputPrice: " 1.5 ",
    outputPrice: "",
    cacheCreationPrice: "0.25",
    cacheReadPrice: " ",
    peakInputPrice: "9",
    currency: "  ",
    priceVersion: " v2 ",
  }));
  assert.deepEqual(basic, {
    providerId: 2,
    upstreamModel: "gpt-test",
    effort: "medium",
    weight: 75,
    enabled: true,
    inputPricePerM: 1.5,
    outputPricePerM: null,
    cacheCreationPricePerM: 0.25,
    cacheReadPricePerM: null,
    peakInputPricePerM: null,
    peakOutputPricePerM: null,
    peakCacheCreationPricePerM: null,
    peakCacheReadPricePerM: null,
    peakSchedule: null,
    currency: "USD",
    priceVersion: "v2",
  });

  const peak = buildTargetPayload(draftOf({
    enabled: false,
    scheduleEnabled: true,
    utcOffsetMinutes: "480",
    weekdays: [5, 1, 5],
    windows: [{ start: "09:00", end: "12:00" }, { start: "18:00", end: "20:00" }],
    holidays: "2026-10-01 2026-01-01",
    autoHolidays: true,
    peakInputPrice: "3",
    peakOutputPrice: "",
    peakCacheCreationPrice: "1",
    peakCacheReadPrice: "0.5",
  }));
  assert.equal(peak.enabled, false);
  assert.equal(peak.peakInputPricePerM, 3);
  assert.equal(peak.peakOutputPricePerM, null);
  assert.equal(peak.peakCacheCreationPricePerM, 1);
  assert.equal(peak.peakCacheReadPricePerM, 0.5);
  assert.deepEqual(peak.peakSchedule, {
    utcOffsetMinutes: 480,
    weekdays: [1, 5],
    windows: [{ start: "09:00", end: "12:00" }, { start: "18:00", end: "20:00" }],
    holidays: ["2026-01-01", "2026-10-01"],
    autoHolidays: true,
  });
});

test("buildOffsetOptions 保留标准时区并追加未知当前偏移", () => {
  assert.equal(buildOffsetOptions("480"), UTC_OFFSET_OPTIONS);
  assert.equal(buildOffsetOptions("abc"), UTC_OFFSET_OPTIONS);
  const custom = buildOffsetOptions("-500");
  assert.equal(custom.length, UTC_OFFSET_OPTIONS.length + 1);
  const added = custom.find((option) => option.value === "-500");
  assert.deepEqual(added, { value: "-500", label: "UTC-08:20（当前）" });
  assert.ok(custom.every((option, index) => index === 0 || Number(option.value) >= Number(custom[index - 1].value)));
});

test("buildWeightPreview 计算权重占比、分流片段与预览显示", () => {
  const providers = [provider(), provider({ id: 2, name: "provider-b", displayName: "Provider B" })];
  const targets = [
    target({ id: 10, providerId: 1, weight: 50, enabled: true }),
    target({ id: 11, providerId: 2, weight: 30, enabled: true }),
    target({ id: 12, providerId: 2, weight: 99, enabled: false }),
  ];
  const created = buildWeightPreview(draftOf({ weight: "50", enabled: true }), targets, providers, false, null);
  assert.equal(created.weightOk, true);
  assert.equal(created.othersTotal, 80);
  assert.equal(created.previewTotal, 130);
  assert.equal(created.draftShare, 38);
  assert.equal(created.draftActive, true);
  assert.equal(created.showPreviewBar, true);
  assert.equal(created.previewSegments.length, 3);
  assert.deepEqual(created.previewSegments[0], {
    key: "target-10",
    label: "Provider A",
    model: "gpt-test",
    effort: "high",
    weight: 50,
    share: 38,
    tone: 0,
    isSelf: false,
  });
  assert.equal(created.previewSegments[1].key, "target-11");
  assert.equal(created.previewSegments[1].label, "Provider B");
  assert.equal(created.previewSegments[1].tone, 1);
  assert.deepEqual(created.previewSegments[2], {
    key: "draft",
    label: "Provider A",
    model: "gpt-test",
    effort: "medium",
    weight: 50,
    share: 38,
    tone: 2,
    isSelf: true,
  });

  const edited = buildWeightPreview(draftOf({ weight: "50", enabled: true }), targets, providers, true, 10);
  assert.equal(edited.othersTotal, 30);
  assert.equal(edited.previewTotal, 80);
  assert.equal(edited.draftShare, 63);
  assert.deepEqual(edited.previewSegments.map((segment) => segment.key), ["target-11", "draft"]);
  assert.equal(edited.previewSegments[1].share, 63);

  const invalidWeight = buildWeightPreview(draftOf({ weight: "abc" }), targets, providers, false, null);
  assert.equal(invalidWeight.weightOk, false);
  assert.equal(invalidWeight.draftActive, false);
  assert.equal(invalidWeight.draftShare, 0);
  assert.deepEqual(invalidWeight.previewSegments.map((segment) => segment.key), ["target-10", "target-11"]);
  assert.equal(invalidWeight.previewTotal, 80);
  assert.equal(invalidWeight.showPreviewBar, true);

  const disabledDraft = buildWeightPreview(draftOf({ weight: "50", enabled: false }), targets, providers, false, null);
  assert.equal(disabledDraft.draftActive, false);
  assert.deepEqual(disabledDraft.previewSegments.map((segment) => segment.key), ["target-10", "target-11"]);
  assert.equal(disabledDraft.previewTotal, 80);

  const zero = buildWeightPreview(draftOf({ weight: "0", enabled: true }), [], providers, false, null);
  assert.equal(zero.weightOk, true);
  assert.equal(zero.draftActive, true);
  assert.equal(zero.previewTotal, 0);
  assert.equal(zero.draftShare, 0);
  assert.deepEqual(zero.previewSegments, [
    { key: "draft", label: "Provider A", model: "gpt-test", effort: "medium", weight: 0, share: 0, tone: 0, isSelf: true },
  ]);
  assert.equal(zero.showPreviewBar, false);

  const missingProvider = buildWeightPreview(
    draftOf({ providerId: "99", upstreamModel: "  ", weight: "10" }),
    [target({ id: 20, providerId: 77, providerName: "legacy-provider", weight: 10 })],
    providers,
    false,
    null,
  );
  assert.equal(missingProvider.previewSegments[0].label, "legacy-provider");
  assert.equal(missingProvider.previewSegments[1].label, "本次 Target");
  assert.equal(missingProvider.previewSegments[1].model, "待选择模型");
  assert.equal(missingProvider.previewSegments[1].tone, 1);

  const allZeroOthers = buildWeightPreview(draftOf({ weight: "0" }), [target({ id: 30, weight: 0 })], providers, false, null);
  assert.equal(allZeroOthers.showPreviewBar, false);
  assert.equal(allZeroOthers.previewSegments.every((segment) => segment.share === 0), true);
  assert.equal(allZeroOthers.previewSegments.length, 2);
});

test("providerReviewText 与 presetHintText 覆盖预设加载与匹配分支", () => {
  assert.equal(providerReviewText(provider()), "Provider A · provider-a");
  assert.equal(providerReviewText(provider({ displayName: "" })), "provider-a · provider-a");
  assert.equal(providerReviewText(undefined), "未选择");

  const presets = [presetOf()];
  assert.equal(matchedPresetFor(presets, "gpt-test"), presets[0]);
  assert.equal(matchedPresetFor(presets, "missing"), null);
  assert.equal(matchedPresetFor([], "gpt-test"), null);

  const base = {
    presetsLoaded: true,
    presetsFailed: false,
    presets,
    matchedPreset: presets[0],
    selectedPreset: null,
    upstreamModel: "gpt-test",
  };
  assert.equal(presetHintText({ ...base, presetsLoaded: false }), "正在加载计费预设…");
  assert.equal(presetHintText({ ...base, presetsFailed: true }), "计费预设加载失败，已切换为手动填写；可直接填写下方价格与规则。");
  assert.equal(presetHintText({ ...base, presets: [], matchedPreset: null }), "暂无可用计费预设，请手动填写下方价格与规则。");
  assert.equal(
    presetHintText(base),
    "当前上游模型 gpt-test 匹配预设「GPT 测试预设」，可在上方选择套用。",
  );
  assert.equal(
    presetHintText({ ...base, selectedPreset: presets[0] }),
    "已套用与当前上游模型匹配的预设「GPT 测试预设」；手动修改任一价格或规则后将切换为「手动填写」。",
  );
  assert.equal(
    presetHintText({ ...base, matchedPreset: null }),
    "当前上游模型 gpt-test 没有匹配的计费预设，可手动填写价格或选择其他预设。",
  );
  assert.equal(
    presetHintText({ ...base, matchedPreset: null, upstreamModel: "" }),
    "当前上游模型 — 没有匹配的计费预设，可手动填写价格或选择其他预设。",
  );
  assert.equal(
    presetHintText({ ...base, upstreamModel: "" }),
    "当前上游模型 — 匹配预设「GPT 测试预设」，可在上方选择套用。",
  );
});

test("TargetFlow 与 useTargetFlow 接入纯模型、弹窗与 API 调用", () => {
  const view = readFileSync(new URL("../src/views/models/TargetFlow.tsx", import.meta.url), "utf8");
  const hook = readFileSync(new URL("../src/views/models/target-flow/useTargetFlow.ts", import.meta.url), "utf8");
  for (const file of ["draft.ts", "pricing.ts", "schedule.ts", "model.ts", "types.ts"]) {
    const source = readFileSync(new URL(`../src/views/models/target-flow/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /from "react"/, `${file} 应保持纯逻辑可单测`);
  }
  for (const marker of [
    "useTargetFlow",
    "FlowModal",
    "steps={STEPS}",
    "TargetStepWeight",
    "TargetStepReview",
    "WeekdayChips",
    "ScheduleWindowList",
    "HolidaySyncBox",
    "presetHint",
    "target-input-price",
    "target-output-price",
    "target-cache-creation-price",
    "target-cache-read-price",
    "target-peak-input-price",
    "target-peak-output-price",
    "target-peak-cache-creation-price",
    "target-peak-cache-read-price",
    "target-price-version",
  ]) {
    assert.ok(view.includes(marker), `TargetFlow 应保留：${marker}`);
  }
  assert.match(view, /nextLabel=\{step === STEPS\.length - 1 \? \(isEdit \? "保存修改" : "添加 Target"\) : "下一步"\}/);

  for (const marker of [
    'from "./model.ts"',
    "targetSteps(isEdit)",
    "matchedPresetFor(presets, draft.upstreamModel)",
    "buildOffsetOptions(draft.utcOffsetMinutes)",
    "validateTargetStep(step, draft, providers)",
    "validateTargetStep(i, draft, providers)",
    "buildTargetPayload(draft)",
    "buildWeightPreview(",
    "providerReviewText(selectedProvider)",
    "presetHintText({",
    "api.cnHolidays(refresh)",
    "api.createTarget(body)",
    "api.updateTarget(target.id, body)",
    "pricingFromPreset(",
    "presetMatchesTarget(",
    "toggleWeekday",
    "addWindow",
    "removeWindow",
    "patchWindow",
    "isEdit",
    "pricingTouched",
  ]) {
    assert.ok(hook.includes(marker), `useTargetFlow 应保留：${marker}`);
  }
  assert.match(hook, /api\s*\n?\s*\.pricingPresets\(\)/);
  assert.match(hook, /validateTargetStep\(/);
});
