import fs from "node:fs/promises";
import iconv from "iconv-lite";

export class TextDecodeError extends Error {
  code = "TEXT_DECODE_FAILED";
}

/** Decode common Chinese/English text encodings without a native ICU dependency. */
export async function decodeTextFile(filePath: string, maxBytes: number): Promise<string> {
  const stat = await fs.stat(filePath);
  if (stat.size > maxBytes) {
    throw new TextDecodeError(
      `TXT 文件过大（${Math.round(stat.size / 1024 / 1024)} MB），上限为 ${Math.round(maxBytes / 1024 / 1024)} MB`,
    );
  }
  const buf = await fs.readFile(filePath);
  if (buf.length === 0) throw new TextDecodeError("TXT 文件为空");

  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString("utf8");
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return iconv.decode(buf.subarray(2), "utf16-le");
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return iconv.decode(buf.subarray(2), "utf16-be");
  }

  const utf8 = buf.toString("utf8");
  if (!utf8.includes("�")) return utf8;

  try {
    const gb = iconv.decode(buf, "gb18030");
    if (!gb.includes("�")) return gb;
  } catch {
    // fall through
  }
  try {
    return iconv.decode(buf, "big5");
  } catch {
    throw new TextDecodeError("无法识别 TXT 文件编码，请转换为 UTF-8 后重试");
  }
}
