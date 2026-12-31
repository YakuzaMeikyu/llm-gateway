import type { PeakSchedule } from "../../api";

const WEEKDAY_LABELS: Record<number, string> = {
  0: "周日",
  1: "周一",
  2: "周二",
  3: "周三",
  4: "周四",
  5: "周五",
  6: "周六",
};

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function clockMinutes(clock: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(clock.trim());
  if (!match) return Number.MAX_SAFE_INTEGER;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function utcOffsetLabel(minutes: number): string {
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `UTC${sign}${hh}:${mm}`;
}

export function weekdaysLabel(weekdays: number[]): string {
  const set = new Set(weekdays);
  const ordered = WEEKDAY_ORDER.filter((day) => set.has(day));
  if (ordered.length === 0) return "未选择星期";
  if (ordered.length === 7) return "周一至周日";
  if (ordered.length === 6 && [1, 2, 3, 4, 5, 6].every((day) => set.has(day))) return "周一至周六";
  if (ordered.length === 5 && [1, 2, 3, 4, 5].every((day) => set.has(day))) return "周一至周五";
  return ordered.map((day) => WEEKDAY_LABELS[day]).join("、");
}

export function windowsLabel(windows: Array<{ start: string; end: string }>): string {
  if (windows.length === 0) return "未配置时间段";
  return [...windows]
    .map((window) => ({ start: window.start.trim(), end: window.end.trim() }))
    .sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start))
    .map((window) => `${window.start}–${window.end}`)
    .join("、");
}

export function scheduleSummary(schedule: PeakSchedule): string {
  const holidays = schedule.autoHolidays
    ? `节假日自动同步中国法定节假日（${schedule.holidays.length} 天）`
    : schedule.holidays.length > 0
      ? `节假日 ${schedule.holidays.length} 天`
      : "无节假日";
  return `${utcOffsetLabel(schedule.utcOffsetMinutes)} · ${weekdaysLabel(schedule.weekdays)} · ${windowsLabel(schedule.windows)} · ${holidays}`;
}

const MODALITY_LABELS: Record<string, string> = { text: "文本", image: "图片" };

export function modalityLabel(value: string): string {
  return MODALITY_LABELS[value] ?? value;
}

export function inputModalitiesLabel(input: string[]): string {
  return input.length > 0 ? input.map(modalityLabel).join(" / ") : "—";
}

export function modelCapabilitySummary(model: { input: string[]; contextWindow: number; maxTokens: number }): string {
  return `输入 ${inputModalitiesLabel(model.input)} · 上下文 ${model.contextWindow} · 最大输出 ${model.maxTokens}`;
}
