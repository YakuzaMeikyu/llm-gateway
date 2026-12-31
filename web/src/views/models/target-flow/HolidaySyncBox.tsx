import type { CnHolidayCalendar } from "../../../api";
import { formatSyncTime } from "./schedule";

export function HolidaySyncBox({
  calendar,
  loading,
  onRefresh,
}: {
  calendar: CnHolidayCalendar | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  return (
    <div className="holiday-sync-box">
      <div className="holiday-sync-info">
        <strong>
          {calendar
            ? `已同步 ${calendar.dates.length} 天`
            : loading
              ? "正在同步中国法定节假日…"
              : "尚未同步"}
        </strong>
        {calendar && (
          <span className="hint">
            {calendar.years.length > 0
              ? `覆盖 ${calendar.years.join("、")} 年`
              : "无年度数据"}
            {" · 来源 "}
            <a
              className="preset-source mono"
              href={calendar.sourceUrl}
              target="_blank"
              rel="noreferrer"
            >
              {calendar.source}
            </a>
            {calendar.fetchedAt !== null
              ? ` · 最近同步 ${formatSyncTime(calendar.fetchedAt)}`
              : " · 内置回退列表"}
          </span>
        )}
      </div>
      <button
        type="button"
        id="target-holidays-refresh"
        className="btn ghost sm"
        onClick={onRefresh}
        disabled={loading}
      >
        {loading ? "同步中…" : "立即同步"}
      </button>
    </div>
  );
}
