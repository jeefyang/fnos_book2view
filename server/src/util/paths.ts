import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import type { BookFormat } from "../../../shared/types.js";

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export class PathError extends Error {
  code = "INVALID_PATH";
}

/**
 * Normalize a user-supplied path and reject traversal / control characters.
 * Accepts POSIX paths (production) and Windows paths (local development).
 */
export function normalizeUserPath(raw: string): string {
  if (typeof raw !== "string" || raw.trim() === "" || raw.length > 4096) {
    throw new PathError("路径为空或过长");
  }
  if (CONTROL_CHARS.test(raw)) {
    throw new PathError("路径包含非法字符");
  }
  const normalized = raw.replace(/\\/g, "/");
  if (normalized.split("/").some((part) => part === "..")) {
    throw new PathError("路径不能包含 ..");
  }
  const isWindowsAbsolute = /^[a-zA-Z]:\//.test(normalized);
  if (!normalized.startsWith("/") && !(process.platform === "win32" && isWindowsAbsolute)) {
    throw new PathError("必须使用绝对路径");
  }
  const resolved =
    process.platform === "win32" && isWindowsAbsolute
      ? path.win32.resolve(normalized)
      : path.posix.resolve(normalized);
  if (!path.isAbsolute(resolved)) {
    throw new PathError("必须使用绝对路径");
  }
  return resolved;
}

export function isSubPath(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Resolve symlinks and make sure the real path is still inside one of the roots. */
export async function realPathWithinAny(
  filePath: string,
  roots: string[],
): Promise<{ real: string; root: string } | null> {
  let real: string;
  try {
    real = await fs.realpath(filePath);
  } catch {
    return null;
  }
  for (const root of roots) {
    let realRoot: string;
    try {
      realRoot = await fs.realpath(root);
    } catch {
      continue;
    }
    if (isSubPath(realRoot, real)) {
      return { real, root: realRoot };
    }
  }
  return null;
}

export function safeStem(input: string, fallback = "book"): string {
  const base = input
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    ?.replace(/\.[^.]+$/, "")
    .trim();
  const cleaned = (base || fallback)
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .trim();
  return (cleaned || fallback).slice(0, 80);
}

export function safeFileName(input: string, fallback = "book"): string {
  const base = input.replace(/\\/g, "/").split("/").pop()?.trim() || fallback;
  const ext = path.extname(base).slice(0, 12);
  const stem = safeStem(base, fallback);
  return `${stem}${ext}`.slice(0, 120);
}

export function newId(): string {
  return crypto.randomUUID();
}

export function shortId(id: string): string {
  return id.replace(/-/g, "").slice(0, 8);
}

export function timestampSlug(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export function outputBaseName(name: string): string {
  return safeStem(name, "book");
}

export function assertFormat(value: string): BookFormat {
  const formats: BookFormat[] = [
    "pdf",
    "epub",
    "mobi",
    "azw",
    "azw3",
    "fb2",
    "cbz",
    "cbr",
    "txt",
  ];
  if (!formats.includes(value as BookFormat)) {
    throw new PathError("不支持的书籍格式");
  }
  return value as BookFormat;
}

export function pageFileName(index: number, imageFormat: "jpeg" | "png" | "webp"): string {
  const ext = imageFormat === "png" ? "png" : imageFormat === "webp" ? "webp" : "jpg";
  return `page-${String(index + 1).padStart(8, "0")}.${ext}`;
}
