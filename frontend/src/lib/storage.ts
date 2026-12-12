import type { JobOptions } from "@shared/types";

const OPTIONS_KEY = "b2v_options_v2";
const LEGACY_OPTIONS_KEY = "b2v_options_v1";
const LEGACY_DEFAULT_WIDTH = 1240;
const THEME_KEY = "b2v_theme";
const TAB_KEY = "b2v_tab";

export const DEFAULT_OPTIONS: JobOptions = {
  imageFormat: "jpeg",
  width: 0,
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

function migrateLegacy(saved: Partial<JobOptions> | null): Partial<JobOptions> {
  if (!saved) return {};
  const migrated = { ...saved };
  // Only replace the old defaults; explicit non-default choices survive.
  if (migrated.width === LEGACY_DEFAULT_WIDTH) migrated.width = DEFAULT_OPTIONS.width;
  if (migrated.output === "library") migrated.output = "source";
  return migrated;
}

export function loadOptions(): JobOptions {
  const saved =
    read<Partial<JobOptions> | null>(OPTIONS_KEY, null) ??
    migrateLegacy(read<Partial<JobOptions> | null>(LEGACY_OPTIONS_KEY, null));
  const imageFormat =
    saved.imageFormat === "png" || saved.imageFormat === "webp" ? saved.imageFormat : "jpeg";
  const width =
    typeof saved.width === "number" && Number.isFinite(saved.width) && saved.width >= 0
      ? Math.round(saved.width)
      : DEFAULT_OPTIONS.width;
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
    imageFormat,
    width,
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
