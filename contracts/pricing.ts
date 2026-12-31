import {
  PEAK_SCHEDULE_HOLIDAYS_MAX_ITEMS,
  PEAK_SCHEDULE_UTC_OFFSET_MAX,
  PEAK_SCHEDULE_UTC_OFFSET_MIN,
  PEAK_SCHEDULE_WEEKDAYS_MAX_ITEMS,
  PEAK_SCHEDULE_WEEKDAYS_MAX_VALUE,
  PEAK_SCHEDULE_WEEKDAYS_MIN_ITEMS,
  PEAK_SCHEDULE_WEEKDAYS_MIN_VALUE,
  PEAK_SCHEDULE_WINDOWS_MAX_ITEMS,
  PEAK_SCHEDULE_WINDOWS_MIN_ITEMS,
} from "./peak-schedule.generated.ts";

export interface PeakWindowContract {
  start: string;
  end: string;
}

export interface PeakScheduleContract {
  utcOffsetMinutes: number;
  weekdays: number[];
  windows: PeakWindowContract[];
  holidays: string[];
  autoHolidays?: boolean;
}

export interface PriceFieldsContract {
  inputPricePerM: number | null;
  outputPricePerM: number | null;
  cacheCreationPricePerM: number | null;
  cacheReadPricePerM: number | null;
  peakInputPricePerM: number | null;
  peakOutputPricePerM: number | null;
  peakCacheCreationPricePerM: number | null;
  peakCacheReadPricePerM: number | null;
}

export interface TargetPricingContract extends PriceFieldsContract {
  peakSchedule: PeakScheduleContract | null;
}

export interface EffectivePricesContract {
  inputPricePerM: number | null;
  outputPricePerM: number | null;
  cacheCreationPricePerM: number | null;
  cacheReadPricePerM: number | null;
}

export interface EffectiveTargetPricesContract extends EffectivePricesContract {
  isPeak: boolean;
}

export interface LocalTimeContract {
  day: number;
  minuteOfDay: number;
  weekday: number;
}

export class PeakScheduleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PeakScheduleError";
  }
}

const MS_PER_DAY = 86_400_000;
const MS_PER_MINUTE = 60_000;
const PEAK_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseClockMinutes(text: string): number | null {
  if (typeof text !== "string" || !/^\d{2}:\d{2}$/.test(text)) return null;
  const hour = Number(text.slice(0, 2));
  const minute = Number(text.slice(3, 5));
  if (hour === 24 && minute === 0) return 1440;
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

export function localTime(tsMs: number, utcOffsetMinutes: number): LocalTimeContract {
  const localMs = tsMs + utcOffsetMinutes * MS_PER_MINUTE;
  const day = Math.floor(localMs / MS_PER_DAY);
  const remainder = localMs - day * MS_PER_DAY;
  const minuteOfDay = Math.floor(remainder / MS_PER_MINUTE);
  const weekday = (((day + 4) % 7) + 7) % 7;
  return { day, minuteOfDay, weekday };
}

function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + 719_468;
  const era = Math.trunc((z >= 0 ? z : z - 146_096) / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.trunc((doe - Math.trunc(doe / 1_460) + Math.trunc(doe / 36_524) - Math.trunc(doe / 146_096)) / 365);
  let year = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.trunc(yoe / 4) - Math.trunc(yoe / 100));
  const mp = Math.trunc((5 * doy + 2) / 153);
  const day = doy - Math.trunc((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  if (month <= 2) year += 1;
  return { year, month, day };
}

export function localDateString(tsMs: number, utcOffsetMinutes: number): string {
  const { year, month, day } = civilFromDays(localTime(tsMs, utcOffsetMinutes).day);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function isPeak(schedule: PeakScheduleContract, tsMs: number): boolean {
  const local = localTime(tsMs, schedule.utcOffsetMinutes);
  if (!schedule.weekdays.includes(local.weekday)) return false;
  if (schedule.holidays.length > 0) {
    const date = localDateString(tsMs, schedule.utcOffsetMinutes);
    if (schedule.holidays.includes(date)) return false;
  }
  return schedule.windows.some((window) => {
    const start = parseClockMinutes(window.start);
    const end = parseClockMinutes(window.end);
    return start !== null && end !== null && start <= local.minuteOfDay && local.minuteOfDay < end;
  });
}

export function effectivePricesForPeriod(pricing: PriceFieldsContract, peak: boolean): EffectivePricesContract {
  if (peak) {
    return {
      inputPricePerM: pricing.peakInputPricePerM ?? pricing.inputPricePerM,
      outputPricePerM: pricing.peakOutputPricePerM ?? pricing.outputPricePerM,
      cacheCreationPricePerM: pricing.peakCacheCreationPricePerM ?? pricing.cacheCreationPricePerM,
      cacheReadPricePerM: pricing.peakCacheReadPricePerM ?? pricing.cacheReadPricePerM,
    };
  }
  return {
    inputPricePerM: pricing.inputPricePerM,
    outputPricePerM: pricing.outputPricePerM,
    cacheCreationPricePerM: pricing.cacheCreationPricePerM,
    cacheReadPricePerM: pricing.cacheReadPricePerM,
  };
}

export function effectivePrices(target: TargetPricingContract, tsMs: number): EffectiveTargetPricesContract {
  const peak = target.peakSchedule !== null && target.peakSchedule !== undefined && isPeak(target.peakSchedule, tsMs);
  return { isPeak: peak, ...effectivePricesForPeriod(target, peak) };
}

export function computeCostMicros(
  promptTokens: number | null | undefined,
  completionTokens: number | null | undefined,
  inputPricePerM: number | null | undefined,
  outputPricePerM: number | null | undefined,
  cacheCreationTokens: number | null | undefined = null,
  cacheReadTokens: number | null | undefined = null,
  cacheCreationPricePerM: number | null | undefined = null,
  cacheReadPricePerM: number | null | undefined = null,
): number | null {
  if (
    promptTokens === null ||
    promptTokens === undefined ||
    completionTokens === null ||
    completionTokens === undefined ||
    inputPricePerM === null ||
    inputPricePerM === undefined ||
    outputPricePerM === null ||
    outputPricePerM === undefined
  ) {
    return null;
  }
  const uncachedPromptTokens = Math.max(0, promptTokens - (cacheCreationTokens ?? 0) - (cacheReadTokens ?? 0));
  const effectiveCacheCreationPrice = cacheCreationPricePerM ?? inputPricePerM;
  const effectiveCacheReadPrice = cacheReadPricePerM ?? inputPricePerM;
  return Math.round(
    uncachedPromptTokens * inputPricePerM +
      completionTokens * outputPricePerM +
      (cacheCreationTokens ?? 0) * effectiveCacheCreationPrice +
      (cacheReadTokens ?? 0) * effectiveCacheReadPrice,
  );
}

function parsePeakUtcOffset(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < PEAK_SCHEDULE_UTC_OFFSET_MIN || value > PEAK_SCHEDULE_UTC_OFFSET_MAX) {
    throw new PeakScheduleError(`peakSchedule.utcOffsetMinutes 必须是 ${PEAK_SCHEDULE_UTC_OFFSET_MIN}..${PEAK_SCHEDULE_UTC_OFFSET_MAX} 的整数`);
  }
  return value;
}

function parsePeakWeekdays(value: unknown): number[] {
  const message = `peakSchedule.weekdays 必须是 ${PEAK_SCHEDULE_WEEKDAYS_MIN_ITEMS}..${PEAK_SCHEDULE_WEEKDAYS_MAX_ITEMS} 个 ${PEAK_SCHEDULE_WEEKDAYS_MIN_VALUE}..${PEAK_SCHEDULE_WEEKDAYS_MAX_VALUE} 的不重复整数`;
  if (!Array.isArray(value) || value.length < PEAK_SCHEDULE_WEEKDAYS_MIN_ITEMS || value.length > PEAK_SCHEDULE_WEEKDAYS_MAX_ITEMS) {
    throw new PeakScheduleError(message);
  }
  const seen = new Set<number>();
  for (const raw of value) {
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < PEAK_SCHEDULE_WEEKDAYS_MIN_VALUE || raw > PEAK_SCHEDULE_WEEKDAYS_MAX_VALUE) {
      throw new PeakScheduleError(message);
    }
    if (seen.has(raw)) throw new PeakScheduleError(message);
    seen.add(raw);
  }
  return [...seen].sort((a, b) => a - b);
}

function parsePeakClock(value: unknown, boundary: "start" | "end"): number {
  const message =
    boundary === "start"
      ? "peakSchedule.windows 的 start 必须是 00:00..23:59 的 HH:MM"
      : "peakSchedule.windows 的 end 必须是 00:01..24:00 的 HH:MM";
  if (typeof value !== "string") throw new PeakScheduleError(message);
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new PeakScheduleError(message);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59 || hours > 24) throw new PeakScheduleError(message);
  if (boundary === "start") {
    if (hours > 23) throw new PeakScheduleError(message);
    return hours * 60 + minutes;
  }
  if (hours === 24 && minutes !== 0) throw new PeakScheduleError(message);
  return hours * 60 + minutes;
}

function parsePeakWindows(value: unknown): PeakWindowContract[] {
  if (!Array.isArray(value) || value.length < PEAK_SCHEDULE_WINDOWS_MIN_ITEMS || value.length > PEAK_SCHEDULE_WINDOWS_MAX_ITEMS) {
    throw new PeakScheduleError(`peakSchedule.windows 必须是 ${PEAK_SCHEDULE_WINDOWS_MIN_ITEMS}..${PEAK_SCHEDULE_WINDOWS_MAX_ITEMS} 个窗口的数组`);
  }
  const windows: Array<{ startMin: number; start: string; end: string }> = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new PeakScheduleError("peakSchedule.windows 的每个窗口必须是包含 start 与 end 的对象");
    }
    const entry = raw as Record<string, unknown>;
    const startMin = parsePeakClock(entry.start, "start");
    const endMin = parsePeakClock(entry.end, "end");
    if (startMin >= endMin) throw new PeakScheduleError("peakSchedule.windows 的结束时间必须晚于开始时间");
    windows.push({ startMin, start: entry.start as string, end: entry.end as string });
  }
  windows.sort((a, b) => a.startMin - b.startMin);
  return windows.map(({ start, end }) => ({ start, end }));
}

function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

export function parsePeakHolidays(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > PEAK_SCHEDULE_HOLIDAYS_MAX_ITEMS) {
    throw new PeakScheduleError(`peakSchedule.holidays 必须是 0..${PEAK_SCHEDULE_HOLIDAYS_MAX_ITEMS} 个 YYYY-MM-DD 日期`);
  }
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "string") throw new PeakScheduleError("peakSchedule.holidays 必须是合法的 YYYY-MM-DD 日期");
    const match = PEAK_DATE_PATTERN.exec(raw);
    if (!match) throw new PeakScheduleError("peakSchedule.holidays 必须是合法的 YYYY-MM-DD 日期");
    if (!isRealCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
      throw new PeakScheduleError("peakSchedule.holidays 必须是合法的 YYYY-MM-DD 日期");
    }
    if (seen.has(raw)) throw new PeakScheduleError("peakSchedule.holidays 不能包含重复日期");
    seen.add(raw);
  }
  return [...seen].sort();
}

function parseAutoHolidays(value: unknown): true | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new PeakScheduleError("peakSchedule.autoHolidays 必须是布尔值");
  return value ? true : undefined;
}

export function parsePeakSchedule(value: unknown): PeakScheduleContract | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new PeakScheduleError("peakSchedule 必须是对象或 null");
  const raw = value as Record<string, unknown>;
  const schedule: PeakScheduleContract = {
    utcOffsetMinutes: parsePeakUtcOffset(raw.utcOffsetMinutes),
    weekdays: parsePeakWeekdays(raw.weekdays),
    windows: parsePeakWindows(raw.windows),
    holidays: parsePeakHolidays(raw.holidays),
  };
  const autoHolidays = parseAutoHolidays(raw.autoHolidays);
  if (autoHolidays) schedule.autoHolidays = true;
  return schedule;
}
