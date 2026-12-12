import fs from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl";
import type { BookFormat } from "../../../shared/types.js";

const FORMAT_EXTENSIONS: Record<string, BookFormat> = {
  ".pdf": "pdf",
  ".epub": "epub",
  ".mobi": "mobi",
  ".azw": "azw",
  ".azw3": "azw3",
  ".fb2": "fb2",
  ".cbz": "cbz",
  ".cbr": "cbr",
  ".txt": "txt",
};

export function isBookFileName(fileName: string): boolean {
  return Boolean(FORMAT_EXTENSIONS[path.extname(fileName).toLowerCase()]);
}

export interface DetectedBook {
  format: BookFormat;
  /** Human readable evidence used in diagnostics. */
  reason: string;
}

export class UnsupportedFormatError extends Error {
  code = "UNSUPPORTED_FORMAT";
}

function extFormat(fileName: string): BookFormat | undefined {
  return FORMAT_EXTENSIONS[path.extname(fileName).toLowerCase()];
}

async function readHead(filePath: string, length = 4096): Promise<Buffer> {
  const handle = await fs.open(filePath, "r");
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function looksLikeText(buf: Buffer): boolean {
  if (buf.length === 0) return false;
  if (buf.includes(0)) return false;
  let suspicious = 0;
  for (const byte of buf) {
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) suspicious += 1;
  }
  return suspicious / buf.length < 0.01;
}

const MAX_ZIP_ENTRIES = 20_000;
const MAX_ZIP_NAME_BYTES = 8 * 1024 * 1024;

function zipEntries(filePath: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: true }, (err, zip) => {
      if (err || !zip) {
        reject(err || new Error("无法读取 ZIP"));
        return;
      }
      const names: string[] = [];
      let nameBytes = 0;
      let finished = false;
      const finish = (): void => {
        if (finished) return;
        finished = true;
        try {
          zip.close();
        } catch {
          // ignore
        }
        resolve(names);
      };
      zip.on("entry", (entry: yauzl.Entry) => {
        nameBytes += Buffer.byteLength(entry.fileName, "utf8");
        if (names.length >= MAX_ZIP_ENTRIES || nameBytes > MAX_ZIP_NAME_BYTES) {
          // The container is too large to classify safely; stop enumerating
          // rather than let a crafted archive stall the main thread.
          finish();
          return;
        }
        names.push(entry.fileName);
        zip.readEntry();
      });
      zip.on("end", finish);
      zip.on("error", (zipErr) => {
        if (finished) return;
        finished = true;
        reject(zipErr);
      });
      zip.readEntry();
    });
  });
}

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|avif)$/i;

/**
 * Detect the real container type, ignoring a wrong/missing extension where
 * the file signature is conclusive. The extension is only a tie-breaker.
 */
export async function detectBook(filePath: string, originalName: string): Promise<DetectedBook> {
  const fromName = extFormat(originalName) || extFormat(filePath);
  const head = await readHead(filePath);

  if (head.subarray(0, 5).toString("latin1") === "%PDF-") {
    return { format: "pdf", reason: "PDF signature" };
  }
  if (head.subarray(0, 4).toString("latin1") === "Rar!") {
    return { format: "cbr", reason: "RAR signature" };
  }
  if (head.subarray(0, 4).toString("latin1") === "PK\u0003\u0004") {
    let names: string[] = [];
    try {
      names = await zipEntries(filePath);
    } catch {
      // A damaged ZIP may still be a valid EPUB/CBZ for MuPDF; fall through.
    }
    if (names.some((n) => n.toLowerCase() === "meta-inf/container.xml")) {
      return { format: "epub", reason: "EPUB container" };
    }
    const images = names.filter((n) => IMAGE_EXT.test(n));
    if (images.length > 0) return { format: "cbz", reason: "ZIP image archive" };
    if (fromName === "epub" || fromName === "cbz") {
      return { format: fromName, reason: "extension + ZIP" };
    }
  }

  const palm = head.subarray(60, 68).toString("latin1");
  if (palm === "BOOKMOBI" || palm === "TEXtREAd") {
    const format = fromName === "azw3" ? "azw3" : fromName === "azw" ? "azw" : "mobi";
    return { format, reason: `PalmDB ${palm}` };
  }

  const textHead = head.toString("utf8").trimStart();
  if (/<FictionBook[\s>]/i.test(textHead)) {
    return { format: "fb2", reason: "FictionBook XML" };
  }
  if (textHead.startsWith("<?xml") && /FictionBook/i.test(textHead)) {
    return { format: "fb2", reason: "FictionBook XML declaration" };
  }

  if (fromName) {
    // Trust a valid extension when the signature is inconclusive; MuPDF will
    // give a precise error if the file is corrupt.
    if (fromName === "txt" && !looksLikeText(head)) {
      throw new UnsupportedFormatError("该 TXT 文件看起来是二进制文件，无法识别");
    }
    return { format: fromName, reason: "file extension" };
  }

  if (looksLikeText(head)) {
    return { format: "txt", reason: "plain text" };
  }

  throw new UnsupportedFormatError(
    "无法识别这本书的格式。支持 PDF、EPUB、MOBI、AZW3、FB2、CBZ、CBR、TXT。",
  );
}
