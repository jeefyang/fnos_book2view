import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import * as mupdf from "mupdf";
import yazl from "yazl";
import type { BookFormat, JobOptions } from "../../../shared/types.js";
import { pageFileName } from "../util/paths.js";
import { parsePageRange } from "./page-range.js";
import { decodeTextFile } from "./text-decode.js";
import { buildEpub, splitTextIntoChapters } from "./epub.js";
import { convertAzw3ToEpub } from "./azw3.js";
import { convertCbrToCbz } from "./cbr.js";
import { encodeWebp } from "./webp.js";

export class ConversionError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "ConversionError";
  }
}

export class CanceledError extends Error {
  code = "CANCELED";
  constructor() {
    super("任务已取消");
  }
}

export interface EngineRequest {
  jobId: string;
  sourcePath: string;
  sourceName: string;
  format: BookFormat;
  workDir: string;
  outputDir: string;
  zipPath: string;
  options: JobOptions & { password?: string };
  maxPages: number;
  maxTextChars: number;
  language?: string;
}

export interface EngineProgress {
  stage: "preparing" | "rendering" | "packaging";
  current: number;
  total: number;
  percent: number;
  message?: string;
}

export interface EngineResult {
  pageCount: number;
  width: number;
  height: number;
  bytes: number;
  zipBytes?: number;
}

const REFLOW_CSS = `
body { font-family: serif; line-height: 1.65; }
p { margin: 0 0 0.65em 0; text-indent: 2em; }
h1, h2, h3 { line-height: 1.35; }
img { max-width: 100%; }
`;

const REFLOW_WIDTH_PT = 600;
const REFLOW_HEIGHT_PT = 900;
const REFLOW_FONT_PT = 17;
const MAX_OUTPUT_PIXELS = 50_000_000;

function isReflowable(format: BookFormat, doc: mupdf.Document): boolean {
  if (format === "pdf" || format === "cbz" || format === "cbr") return false;
  try {
    const result = (doc as unknown as { isReflowable?: () => unknown }).isReflowable?.();
    if (typeof result === "boolean") return result;
  } catch {
    // Fall back to the format-based decision below.
  }
  return format === "epub" || format === "mobi" || format === "azw" || format === "azw3" || format === "fb2" || format === "txt";
}

async function prepareRenderableSource(req: EngineRequest): Promise<{ file: string; format: BookFormat }> {
  const { format, sourcePath, workDir, sourceName } = req;
  if (format === "azw3") {
    const epubPath = path.join(workDir, "converted.epub");
    await convertAzw3ToEpub(
      sourcePath,
      workDir,
      epubPath,
      path.parse(sourceName).name || "AZW3 书籍",
      req.maxTextChars,
    );
    return { file: epubPath, format: "epub" };
  }
  if (format === "cbr") {
    const cbzPath = path.join(workDir, "converted.cbz");
    const inputSize = (await fs.stat(sourcePath)).size;
    const unpackBudget = Math.min(
      2 * 1024 * 1024 * 1024,
      Math.max(64 * 1024 * 1024, inputSize * 3),
    );
    await convertCbrToCbz(
      sourcePath,
      workDir,
      cbzPath,
      req.maxPages,
      unpackBudget,
      req.options.password,
    );
    return { file: cbzPath, format: "cbz" };
  }
  if (format === "txt") {
    const text = await decodeTextFile(sourcePath, req.maxTextChars * 4);
    if (text.length > req.maxTextChars) {
      throw new ConversionError(
        "TEXT_TOO_LONG",
        `TXT 文本超过 ${req.maxTextChars.toLocaleString("en-US")} 字符上限，请先拆分文件`,
      );
    }
    const title = path.parse(sourceName).name || "TXT 书籍";
    const chapters = splitTextIntoChapters(text, title);
    if (chapters.length === 0) throw new ConversionError("EMPTY_BOOK", "TXT 文件没有可转换的内容");
    const epubPath = path.join(workDir, "converted.epub");
    await buildEpub({ title, chapters, outputPath: epubPath, language: req.language });
    return { file: epubPath, format: "epub" };
  }
  return { file: sourcePath, format };
}

async function writeZip(
  zipPath: string,
  pages: string[],
  meta: Record<string, unknown>,
  imageFormat: JobOptions["imageFormat"],
  isCanceled: () => boolean,
): Promise<number> {
  await fs.access(path.dirname(zipPath));
  const tmp = `${zipPath}.tmp-${process.pid}-${Date.now()}`;
  const zip = new yazl.ZipFile();
  const stream = fsSync.createWriteStream(tmp, { flags: "wx", mode: 0o600 });
  const done = new Promise<void>((resolve, reject) => {
    stream.on("close", resolve);
    stream.on("error", reject);
    zip.outputStream.on("error", reject);
  });
  zip.outputStream.pipe(stream);
  try {
    for (const page of pages) {
      if (isCanceled()) throw new CanceledError();
      zip.addFile(page, path.basename(page), { compress: imageFormat === "png" });
    }
    zip.addBuffer(Buffer.from(JSON.stringify(meta, null, 2)), "book2view.json");
    if (isCanceled()) throw new CanceledError();
    zip.end();
    await done;
    await fs.rename(tmp, zipPath);
    const stat = await fs.stat(zipPath);
    return stat.size;
  } catch (err) {
    try {
      stream.destroy();
    } catch {
      // ignore
    }
    try {
      zip.end();
    } catch {
      // ignore
    }
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await dirSize(full);
    else if (entry.isFile()) total += (await fs.stat(full)).size;
  }
  return total;
}

export async function convertBook(
  req: EngineRequest,
  onProgress: (progress: EngineProgress) => Promise<void> | void,
  isCanceled: () => boolean,
): Promise<EngineResult> {
  const { options } = req;
  await fs.mkdir(req.workDir, { recursive: true });
  await fs.mkdir(req.outputDir, { recursive: true });

  if (options.zip === options.keepPages) {
    throw new ConversionError(
      "INVALID_OPTIONS",
      "请选择输出图片文件夹或 ZIP 压缩包（二选一）",
    );
  }

  await onProgress({
    stage: "preparing",
    current: 0,
    total: 0,
    percent: 1,
    message: "正在准备文档",
  });

  const prepared = await prepareRenderableSource(req);
  if (isCanceled()) throw new CanceledError();

  let doc: mupdf.Document;
  try {
    doc = mupdf.Document.openDocument(prepared.file);
  } catch (err) {
    throw new ConversionError(
      "OPEN_FAILED",
      `无法打开这本书：${err instanceof Error ? err.message : "格式损坏或不受支持"}`,
    );
  }

  const pages: string[] = [];
  try {
    if (doc.needsPassword()) {
      const password = options.password || "";
      if (!password) {
        throw new ConversionError("PASSWORD_REQUIRED", "这本书已加密，请输入打开密码");
      }
      const authenticated = doc.authenticatePassword(password);
      if (authenticated <= 0) {
        throw new ConversionError("BAD_PASSWORD", "密码不正确，无法打开加密文档");
      }
    }

    const reflowable = isReflowable(prepared.format, doc);
    if (reflowable) {
      try {
        if (typeof doc.style === "function") doc.style(true, REFLOW_CSS);
      } catch {
        // Some documents do not support user CSS.
      }
      doc.layout(REFLOW_WIDTH_PT, REFLOW_HEIGHT_PT, REFLOW_FONT_PT);
    }

    const totalPages = doc.countPages();
    if (!Number.isInteger(totalPages) || totalPages < 1) {
      throw new ConversionError("EMPTY_BOOK", "文档中没有可转换的页面");
    }
    if (totalPages > req.maxPages) {
      throw new ConversionError(
        "TOO_MANY_PAGES",
        `文档共 ${totalPages} 页，超过单次转换上限 ${req.maxPages} 页`,
      );
    }

    const selected = parsePageRange(options.pageRange, totalPages);
    const requestedWidth = Math.round(options.width);
    let outWidth = 0;
    let outHeight = 0;
    const ext = options.imageFormat;
    const colorSpace = options.grayscale ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB;

    await onProgress({
      stage: "rendering",
      current: 0,
      total: selected.length,
      percent: 2,
      message: `共 ${selected.length} 页`,
    });

    for (const [rendered, pageIndex] of selected.entries()) {
      if (isCanceled()) throw new CanceledError();

      const page = doc.loadPage(pageIndex);
      let pix: mupdf.Pixmap | undefined;
      try {
        const bounds = page.getBounds();
        const pageWidth = bounds[2] - bounds[0];
        const pageHeight = bounds[3] - bounds[1];
        if (!(pageWidth > 0) || !(pageHeight > 0)) {
          throw new ConversionError("INVALID_PAGE", `第 ${pageIndex + 1} 页尺寸无效`);
        }
        const scale = requestedWidth > 0 ? requestedWidth / pageWidth : 1;
        const pixelWidth = requestedWidth > 0 ? requestedWidth : Math.max(1, Math.round(pageWidth));
        const outputHeight = Math.round(pageHeight * scale);
        if (
          !Number.isFinite(outputHeight) ||
          outputHeight < 1 ||
          outputHeight > MAX_OUTPUT_PIXELS / pixelWidth
        ) {
          throw new ConversionError(
            "PAGE_TOO_LARGE",
            `第 ${pageIndex + 1} 页的输出尺寸过大，请降低输出宽度或检查源文件`,
          );
        }
        // [a b c d e f] with x' = a*x + c*y + e, y' = b*x + d*y + f.
        const matrix: mupdf.Matrix = [
          scale,
          0,
          0,
          scale,
          -bounds[0] * scale,
          -bounds[1] * scale,
        ];
        pix = page.toPixmap(matrix, colorSpace, false, true);
        const bytes =
          ext === "webp"
            ? await encodeWebp(pix, options.quality)
            : ext === "png"
              ? pix.asPNG()
              : pix.asJPEG(options.quality);
        if (rendered === 0) {
          outWidth = pix.getWidth();
          outHeight = pix.getHeight();
        }
        const fileName = pageFileName(rendered, ext);
        await fs.writeFile(path.join(req.outputDir, fileName), bytes, { flag: "wx" });
        pages.push(fileName);
      } finally {
        try {
          pix?.destroy();
        } catch {
          // ignore
        }
        try {
          page.destroy();
        } catch {
          // ignore
        }
      }

      const percent = Math.min(96, 2 + Math.round(((rendered + 1) / selected.length) * 92));
      await onProgress({
        stage: "rendering",
        current: pageIndex + 1,
        total: totalPages,
        percent,
        message: `正在渲染第 ${pageIndex + 1} / ${totalPages} 页`,
      });
    }

    const meta = {
      app: "book2view",
      version: "1.1.0",
      sourceName: req.sourceName,
      format: req.format,
      createdAt: new Date().toISOString(),
      pageCount: pages.length,
      width: outWidth,
      height: outHeight,
      imageFormat: options.imageFormat,
      quality: options.imageFormat === "png" ? undefined : options.quality,
      grayscale: options.grayscale,
      pageRange: options.pageRange || undefined,
      sourcePageCount: totalPages,
    };
    await fs.writeFile(path.join(req.outputDir, "book2view.json"), JSON.stringify(meta, null, 2), {
      flag: "wx",
    });

    let zipBytes: number | undefined;
    if (options.zip) {
      await onProgress({
        stage: "packaging",
        current: pages.length,
        total: totalPages,
        percent: 97,
        message: "正在生成压缩包",
      });
      if (isCanceled()) throw new CanceledError();
      zipBytes = await writeZip(
        req.zipPath,
        pages.map((name) => path.join(req.outputDir, name)),
        meta,
        options.imageFormat,
        isCanceled,
      );
    }

    if (!options.keepPages) {
      await fs.rm(req.outputDir, { recursive: true, force: true });
    }

    const bytes = options.keepPages ? await dirSize(req.outputDir) : 0;
    return {
      pageCount: pages.length,
      width: outWidth,
      height: outHeight,
      bytes,
      zipBytes,
    };
  } finally {
    try {
      doc.destroy();
    } catch {
      // ignore
    }
  }
}
