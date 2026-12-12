import type { JobOptions } from "@shared/types";

const OPTIONS_KEY = "b2v_options_v1";
const THEME_KEY = "b2v_theme";
const TAB_KEY = "b2v_tab";

export const DEFAULT_OPTIONS: JobOptions = {
  imageFormat: "jpeg",
  width: 1240,
  quality: 90,
  grayscale: false,
  pageRange: "",
  output: "source",
  keepPages: true,
  zip: false,
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage may be unavailable in private webviews
  }
}

export function loadOptions(): JobOptions {
  const saved = read<Partial<JobOptions>>(OPTIONS_KEY, {});
  let keepPages = saved.keepPages !== false;
  let zip = saved.zip === true;
  if (keepPages === zip) {
    keepPages = true;
    zip = false;
  }
  const output =
    saved.output === "custom" || saved.output === "library" || saved.output === "source"
      ? saved.output
      : "source";
  return {
    ...DEFAULT_OPTIONS,
    ...saved,
    output,
    outputPath: undefined,
    keepPages,
    zip,
  };
}

export function saveOptions(options: JobOptions): void {
  write(OPTIONS_KEY, {
    ...options,
    output: options.output,
    outputPath: undefined,
  });
}

export type ThemeMode = "auto" | "light" | "dark";

export function loadTheme(): ThemeMode {
  const saved = read<ThemeMode>(THEME_KEY, "auto");
  return saved === "light" || saved === "dark" ? saved : "auto";
}

export function saveTheme(theme: ThemeMode): void {
  write(THEME_KEY, theme);
}

export function loadTab(): "new" | "jobs" {
  const saved = read<string>(TAB_KEY, "new");
  return saved === "jobs" ? "jobs" : "new";
}

export function saveTab(tab: "new" | "jobs"): void {
  write(TAB_KEY, tab);
}
