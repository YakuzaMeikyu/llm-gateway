import { MAX_PEAK_WINDOWS } from "./schedule";
import type { PeakWindowDraft } from "./types";

export function ScheduleWindowList({
  windows,
  onPatch,
  onRemove,
  onAdd,
}: {
  windows: PeakWindowDraft[];
  onPatch: (index: number, partial: Partial<PeakWindowDraft>) => void;
  onRemove: (index: number) => void;
  onAdd: () => void;
}) {
  return (
    <>
      <div className="schedule-windows">
        {windows.map((window, index) => (
          <div className="schedule-window-row" key={index}>
            <input
              id={`target-peak-window-start-${index}`}
              className="input mono schedule-window-input"
              type="text"
              value={window.start}
              placeholder="09:00"
              aria-label={`高峰时间段 ${index + 1} 开始时间`}
              onChange={(e) => onPatch(index, { start: e.target.value })}
            />
            <span className="schedule-window-dash" aria-hidden="true">–</span>
            <input
              id={`target-peak-window-end-${index}`}
              className="input mono schedule-window-input"
              type="text"
              value={window.end}
              placeholder="12:00"
              aria-label={`高峰时间段 ${index + 1} 结束时间`}
              onChange={(e) => onPatch(index, { end: e.target.value })}
            />
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => onRemove(index)}
              disabled={windows.length <= 1}
              aria-label={`删除高峰时间段 ${index + 1}`}
            >
              删除
            </button>
          </div>
        ))}
      </div>
      <div className="row wrap schedule-window-actions">
        <button
          type="button"
          className="btn ghost sm"
          onClick={onAdd}
          disabled={windows.length >= MAX_PEAK_WINDOWS}
        >
          + 添加时段
        </button>
        <span className="hint">
          1–8 个时间段，格式 HH:MM，开始时间须早于结束时间；结束时间可填 24:00 表示到当天结束。
        </span>
      </div>
    </>
  );
}
