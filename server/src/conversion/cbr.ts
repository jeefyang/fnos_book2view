import fs from "node:fs/promises";
import path from "node:path";
import { createExtractorFromFile, type FileHeader } from "node-unrar-js";
import { buildCbz } from "./epub.js";

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|avif)$/i;

export interface CbrResult {
  pages: number;
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

async function directoryBytes(dir: string): Promise<number> {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  let total = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    try {
      total += (await fs.stat(path.join(entry.parentPath, entry.name))).size;
      if (total > 2 * 1024 * 1024 * 1024) return total;
    } catch {
      // ignore files that disappear during the walk
    }
  }
  return total;
}

/**
 * Extract a CBR (RAR comic) and repack it as CBZ, which MuPDF can render.
 * Path traversal and oversized archives are rejected before extraction.
 */
export async function convertCbrToCbz(
  sourcePath: string,
  workDir: string,
  outputPath: string,
  maxPages: number,
  maxUnpackedBytes = 2 * 1024 * 1024 * 1024,
  password?: string,
): Promise<CbrResult> {
  const extractDir = path.join(workDir, "cbr-extract");
  await fs.mkdir(extractDir, { recursive: true });

  // Flatten paths to prevent traversal, but keep duplicate basenames distinct.
  const usedNames = new Map<string, number>();
  const uniqueName = (raw: string): string => {
    const base = path.basename(raw.replace(/\\/g, "/"));
    const ext = path.extname(base);
    const stem = base.slice(0, base.length - ext.length) || "page";
    const seen = (usedNames.get(base) || 0) + 1;
    usedNames.set(base, seen);
    return seen === 1 ? base : `${stem}_${seen}${ext}`;
  };

  let extractor;
  try {
    extractor = await createExtractorFromFile({
      filepath: sourcePath,
      targetPath: extractDir,
      password,
      filenameTransform: uniqueName,
    });
  } catch {
    throw new Error(
      password
        ? "CBR 解压失败：密码错误或压缩包已损坏"
        : "CBR 解压失败：压缩包可能已加密或损坏",
    );
  }

  const list = extractor.getFileList();
  const headers: FileHeader[] = [];
  for (const header of list.fileHeaders) {
    if (header.flags.directory) continue;
    if (!IMAGE_EXT.test(header.name)) continue;
    headers.push(header);
  }
  if (headers.length === 0) {
    throw new Error("CBR 压缩包中没有找到图片页面");
  }
  if (headers.length > maxPages) {
    throw new Error(`CBR 包含 ${headers.length} 页，超过上限 ${maxPages} 页`);
  }
  const declaredBytes = headers.reduce((sum, header) => sum + Math.max(0, header.unpSize), 0);
  if (declaredBytes > maxUnpackedBytes) {
    throw new Error("CBR 解压后体积过大，已停止转换");
  }

  const names = new Set(headers.map((header) => header.name));
  try {
    const extracted = extractor.extract({
      files: (header) => names.has(header.name) && !header.flags.directory,
    });
    // Drain the generator so extraction actually runs.
    for (const _file of extracted.files) {
      void _file;
    }
  } catch {
    throw new Error(
      password
        ? "CBR 解压失败：密码错误或压缩包已损坏"
        : "CBR 解压失败：压缩包可能已加密或损坏",
    );
  }

  const actualBytes = await directoryBytes(extractDir);
  if (actualBytes > maxUnpackedBytes) {
    await fs.rm(extractDir, { recursive: true, force: true }).catch(() => undefined);
    throw new Error("CBR 解压后体积过大，已停止转换");
  }

  const files = await fs.readdir(extractDir, { recursive: true, withFileTypes: true });
  const images = files
    .filter((entry) => entry.isFile() && IMAGE_EXT.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort((a, b) => naturalCompare(path.basename(a), path.basename(b)));

  if (images.length === 0) throw new Error("CBR 解压后没有可用图片");
  if (images.length > maxPages) {
    throw new Error(`CBR 包含 ${images.length} 页，超过上限 ${maxPages} 页`);
  }

  const renamed = images.map((file, index) => {
    const ext = path.extname(file).toLowerCase() || ".jpg";
    return { file, name: `page-${String(index + 1).padStart(8, "0")}${ext}` };
  });

  await buildCbz(renamed, outputPath);
  await fs.rm(extractDir, { recursive: true, force: true }).catch(() => undefined);
  return { pages: renamed.length };
}
