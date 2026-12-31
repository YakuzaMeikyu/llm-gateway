import type { PeakSchedule } from "../../../api";
import { utcOffsetLabel, weekdaysLabel, windowsLabel } from "../labels.ts";
import type { Draft, PeakScheduleDraft } from "./types";

export const MAX_PEAK_WINDOWS = 8;
export const MAX_HOLIDAYS = 366;
export const UTC_OFFSET_MIN = -720;
export const UTC_OFFSET_MAX = 840;
export const UTC_OFFSET_STEP = 15;
export const DEFAULT_UTC_OFFSET = "480";

export const WEEKDAY_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: "周一" },
  { value: 2, label: "周二" },
  { value: 3, label: "周三" },
  { value: 4, label: "周四" },
  { value: 5, label: "周五" },
  { value: 6, label: "周六" },
  { value: 0, label: "周日" },
];

function utcOffsetOptionLabel(minutes: number): string {
  const base = utcOffsetLabel(minutes);
  if (minutes === 480) return `${base}（北京时间）`;
  if (minutes === 0) return `${base}（UTC）`;
  return base;
}

function buildUtcOffsetOptions(): Array<{ value: string; label: string }> {
  const options: Array<{ value: string; label: string }> = [];
  for (let minutes = UTC_OFFSET_MIN; minutes <= UTC_OFFSET_MAX; minutes += UTC_OFFSET_STEP) {
    options.push({ value: String(minutes), label: utcOffsetOptionLabel(minutes) });
  }
  return options;
}

export const UTC_OFFSET_OPTIONS = buildUtcOffsetOptions();

export function defaultScheduleDraft(): PeakScheduleDraft {
  return {
    scheduleEnabled: false,
    utcOffsetMinutes: DEFAULT_UTC_OFFSET,
    weekdays: [1, 2, 3, 4, 5],
    windows: [{ start: "09:00", end: "18:00" }],
    holidays: "",
    autoHolidays: true,
  };
}

export function formatSyncTime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "未知时间";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function scheduleDraftFromPreset(schedule: PeakSchedule | null): PeakScheduleDraft {
  if (!schedule) return defaultScheduleDraft();
  return {
    scheduleEnabled: true,
    utcOffsetMinutes: String(schedule.utcOffsetMinutes),
    weekdays: [...schedule.weekdays],
    windows: schedule.windows.map((window) => ({ start: window.start, end: window.end })),
    holidays: schedule.holidays.join("\n"),
    autoHolidays: schedule.utcOffsetMinutes === 480,
  };
}

function parseClock(raw: string, allowEndOfDay: boolean): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (allowEndOfDay && hh === 24 && mm === 0) return 1440;
  if (hh > 23 || mm > 59) return null;
  return hh * 60 + mm;
}

export function splitHolidayTokens(raw: string): string[] {
  return raw
    .split(/[\s,，;；]+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function isValidLocalDate(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
  const monthDays = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= monthDays[month - 1];
}

function parseHolidays(raw: string): { dates: string[]; error: string | null } {
  const tokens = splitHolidayTokens(raw);
  const dates: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (!isValidLocalDate(token)) return { dates: [], error: `「${token}」不是合法的 YYYY-MM-DD 日期` };
    if (seen.has(token)) return { dates: [], error: `日期「${token}」重复` };
    seen.add(token);
    dates.push(token);
  }
  if (dates.length > MAX_HOLIDAYS) return { dates: [], error: `最多 ${MAX_HOLIDAYS} 天` };
  return { dates: dates.sort(), error: null };
}

export function validateSchedule(draft: Draft): string | null {
  if (!draft.scheduleEnabled) return null;
  const offset = Number(draft.utcOffsetMinutes);
  if (!Number.isInteger(offset) || offset < UTC_OFFSET_MIN || offset > UTC_OFFSET_MAX) {
    return "请选择有效的高峰时段时区（UTC-12:00 至 UTC+14:00）";
  }
  const weekdays = [...new Set(draft.weekdays)].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  if (weekdays.length === 0) return "请至少选择一个高峰时段星期";
  if (draft.windows.length === 0) return "请至少配置一个高峰时间段";
  if (draft.windows.length > MAX_PEAK_WINDOWS) return `高峰时间段最多 ${MAX_PEAK_WINDOWS} 个`;
  for (let index = 0; index < draft.windows.length; index += 1) {
    const window = draft.windows[index];
    const start = parseClock(window.start, false);
    const end = parseClock(window.end, true);
    if (start === null) {
      return `高峰时间段 ${index + 1} 的开始时间格式不正确（需为 HH:MM，00:00–23:59）`;
    }
    if (end === null) {
      return `高峰时间段 ${index + 1} 的结束时间格式不正确（需为 HH:MM，00:01–24:00）`;
    }
    if (start >= end) {
      return `高峰时间段 ${index + 1} 的结束时间必须晚于开始时间`;
    }
  }
  const holidays = parseHolidays(draft.holidays);
  if (holidays.error) return `节假日：${holidays.error}`;
  return null;
}

export function buildPeakSchedule(draft: Draft): PeakSchedule | null {
  if (!draft.scheduleEnabled) return null;
  const schedule: PeakSchedule = {
    utcOffsetMinutes: Number(draft.utcOffsetMinutes),
    weekdays: [...new Set(draft.weekdays)].sort((a, b) => a - b),
    windows: [...draft.windows]
      .map((window) => ({ start: window.start.trim(), end: window.end.trim() }))
      .sort((a, b) => (parseClock(a.start, false) ?? 0) - (parseClock(b.start, false) ?? 0)),
    holidays: parseHolidays(draft.holidays).dates,
  };
  if (draft.autoHolidays) schedule.autoHolidays = true;
  return schedule;
}

export function scheduleReviewText(draft: Draft): string {
  if (!draft.scheduleEnabled) return "未启用（全时段按低峰价格）";
  const offset = Number(draft.utcOffsetMinutes);
  const zone = Number.isFinite(offset) ? utcOffsetLabel(offset) : "UTC";
  const holidayCount = splitHolidayTokens(draft.holidays).length;
  const holidayText = draft.autoHolidays
    ? `自动同步中国法定节假日 ${holidayCount} 天`
    : holidayCount > 0
      ? `节假日 ${holidayCount} 天`
      : "无节假日";
  return `${zone} · ${weekdaysLabel(draft.weekdays)} · ${windowsLabel(draft.windows)} · ${holidayText}`;
}
