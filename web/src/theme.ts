export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "wechat-push-theme";
export const DEFAULT_THEME: Theme = "dark";

export const THEME_OPTIONS: ReadonlyArray<{ value: Theme; label: string }> = [
  { value: "dark", label: "深色" },
  { value: "light", label: "浅色" },
];

export function isTheme(value: unknown): value is Theme {
  return value === "dark" || value === "light";
}

export function themeFromStored(value: string | null): Theme {
  return isTheme(value) ? value : DEFAULT_THEME;
}

export function readStoredTheme(storage: Pick<Storage, "getItem"> | null | undefined): Theme {
  if (!storage) return DEFAULT_THEME;
  try {
    return themeFromStored(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function writeStoredTheme(storage: Pick<Storage, "setItem"> | null | undefined, theme: Theme): void {
  if (!storage) return;
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    return;
  }
}

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

export type ThemeOrigin = { x: number; y: number };

type ThemeTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { finished?: Promise<unknown> } | undefined;
};

type ThemeTransitionOptions = {
  document?: ThemeTransitionDocument | null;
  viewport?: { width: number; height: number };
  reducedMotion?: boolean;
};

export function prefersReducedMotion(win: Window | null = typeof window === "undefined" ? null : window): boolean {
  return Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function switchThemeWithAnimation(
  commit: () => void,
  origin?: ThemeOrigin,
  options: ThemeTransitionOptions = {},
): void {
  const doc = options.document === undefined ? (typeof document === "undefined" ? null : (document as ThemeTransitionDocument)) : options.document;
  const reduced = options.reducedMotion ?? prefersReducedMotion();
  if (!doc || !doc.documentElement || typeof doc.startViewTransition !== "function" || reduced) {
    commit();
    return;
  }
  const root = doc.documentElement;
  const viewport = options.viewport ?? { width: window.innerWidth, height: window.innerHeight };
  const x = origin?.x ?? viewport.width / 2;
  const y = origin?.y ?? viewport.height / 2;
  root.style.setProperty("--theme-origin-x", `${Math.round(x)}px`);
  root.style.setProperty("--theme-origin-y", `${Math.round(y)}px`);
  root.style.setProperty("--theme-origin-r", `${Math.ceil(Math.hypot(Math.max(x, viewport.width - x), Math.max(y, viewport.height - y)))}px`);
  root.classList.add("theme-switching");
  const cleanup = () => root.classList.remove("theme-switching");
  const transition = doc.startViewTransition(commit);
  if (transition && typeof transition.finished?.then === "function") {
    transition.finished.then(cleanup, cleanup);
    return;
  }
  window.setTimeout(cleanup, 480);
}
