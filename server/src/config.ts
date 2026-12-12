import path from "node:path";
import os from "node:os";
import fs from "node:fs";

const DEV_DATA_DIR = path.resolve(process.cwd(), ".devdata");

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  return raw === "1" || raw.toLowerCase() === "true" || raw.toLowerCase() === "yes";
}

const dataDir = path.resolve(process.env.BOOK2VIEW_DATA || DEV_DATA_DIR);
const socketPath = process.env.BOOK2VIEW_SOCKET || "";
const uiCandidates = [
  process.env.BOOK2VIEW_UI,
  path.resolve(process.cwd(), "app", "ui"),
  path.resolve(process.cwd(), "..", "app", "ui"),
].filter((value): value is string => Boolean(value));
const uiDir = path.resolve(
  uiCandidates.find((candidate) => fs.existsSync(candidate)) || uiCandidates[0],
);

const platform = process.env.BOOK2VIEW_PLATFORM || os.platform();
const socketSupported = platform !== "win32";
const useSocket = Boolean(socketPath) && socketSupported;

export const config = {
  appName: "book2view",
  displayName: "书页工坊",
  version: "1.1.1",
  basePath: "/app/book2view",
  uiDir,
  dataDir,
  uploadDir: path.join(dataDir, "uploads"),
  tmpDir: path.join(dataDir, "tmp"),
  jobsFile: path.join(dataDir, "jobs.json"),
  libraryDir: path.resolve(
    process.env.BOOK2VIEW_LIBRARY || path.join(dataDir, "library"),
  ),
  socketPath: useSocket ? socketPath : "",
  port: envInt("PORT", 8787, 1, 65535),
  host: process.env.HOST || "127.0.0.1",
  isProduction: useSocket,
  dev:
    process.env.NODE_ENV === "production"
      ? false
      : envBool("BOOK2VIEW_DEV", !useSocket),
  devUid: envInt("BOOK2VIEW_DEV_UID", 1, 0, 4_000_000_000),
  devUsername: process.env.BOOK2VIEW_DEV_USERNAME || "admin",
  trimSocket: process.env.TRIM_API_SOCKET || "/var/run/trim_open_gateway_apiscope.socket",
  trimToken: process.env.TRIM_API_TOKEN || "",
  concurrency: envInt("BOOK2VIEW_CONCURRENCY", 1, 1, 4),
  maxUploadBytes: envInt("BOOK2VIEW_MAX_UPLOAD_MB", 512, 1, 4096) * 1024 * 1024,
  maxPages: envInt("BOOK2VIEW_MAX_PAGES", 4000, 1, 20000),
  minWidth: 480,
  maxWidth: 4000,
  jobTimeoutMs: envInt("BOOK2VIEW_JOB_TIMEOUT_MIN", 45, 1, 240) * 60 * 1000,
  uploadTtlMs: 24 * 60 * 60 * 1000,
  historyLimit: envInt("BOOK2VIEW_HISTORY", 200, 10, 1000),
  logLevel: process.env.BOOK2VIEW_LOG_LEVEL || "info",
  userAgent: process.env.BOOK2VIEW_UA || "book2view/1.1.1",
  maxTextChars: 4_000_000,
} as const;

export function ensureDirs(): void {
  for (const dir of [
    config.dataDir,
    config.uploadDir,
    config.tmpDir,
    config.libraryDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

export const widthPresets = [0, 1080, 1240, 1654, 2480] as const;
