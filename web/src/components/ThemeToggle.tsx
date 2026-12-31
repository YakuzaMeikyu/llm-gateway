import { Moon, Sun } from "lucide-react";
import { THEME_OPTIONS, type Theme, type ThemeOrigin } from "../theme";

export default function ThemeToggle({
  theme,
  onChange,
}: {
  theme: Theme;
  onChange: (next: Theme, origin?: ThemeOrigin) => void;
}) {
  return (
    <div className="theme-toggle" role="group" aria-label="主题配色">
      {THEME_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          className={theme === option.value ? "active" : ""}
          aria-pressed={theme === option.value}
          aria-label={`${option.label}主题`}
          title={`${option.label}主题`}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            onChange(option.value, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
          }}
        >
          {option.value === "dark" ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}
