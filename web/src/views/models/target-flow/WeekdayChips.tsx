import { WEEKDAY_OPTIONS } from "./schedule";

export function WeekdayChips({
  weekdays,
  onToggle,
}: {
  weekdays: number[];
  onToggle: (day: number) => void;
}) {
  return (
    <div className="chips" role="group" aria-label="高峰时段星期">
      {WEEKDAY_OPTIONS.map((option) => {
        const active = weekdays.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            id={`target-peak-weekday-${option.value}`}
            className={`chip${active ? " active" : ""}`}
            aria-pressed={active}
            onClick={() => onToggle(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
