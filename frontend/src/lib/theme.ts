import { loadTheme, saveTheme, type ThemeMode } from "./storage";

const media = window.matchMedia("(prefers-color-scheme: dark)");
let mode: ThemeMode = loadTheme();
let hostTheme: "light" | "dark" | null = null;

function resolved(): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  if (hostTheme) return hostTheme;
  return media.matches ? "dark" : "light";
}

export function applyTheme(): void {
  const value = resolved();
  document.documentElement.dataset.theme = value;
  document.documentElement.style.colorScheme = value;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", value === "dark" ? "#121a21" : "#f6f1e7");
}

export function setTheme(next: ThemeMode, persist = true): void {
  mode = next;
  if (persist) saveTheme(next);
  applyTheme();
}

/** Apply the fnOS host theme without changing the user's explicit choice or saving it. */
export function applyHostTheme(host: "light" | "dark" | null | undefined): void {
  hostTheme = host === "light" || host === "dark" ? host : null;
  if (mode === "auto") applyTheme();
}

export function getThemeMode(): ThemeMode {
  return mode;
}

export function currentResolvedTheme(): "light" | "dark" {
  return resolved();
}

media.addEventListener("change", () => {
  if (mode === "auto") applyTheme();
});

applyTheme();
