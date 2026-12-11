import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { config } from "../config.js";
import { newId, safeFileName } from "../util/paths.js";
import { detectBook } from "../conversion/detect.js";
import type { UploadRecord } from "../../../shared/types.js";

export class UploadError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

const MAX_PENDING_UPLOADS_PER_USER = 6;
const MAX_PENDING_BYTES_PER_USER = Math.max(config.maxUploadBytes * 2, 64 * 1024 * 1024);

export class UploadManager {
  private records = new Map<string, UploadRecord>();
  private timer?: NodeJS.Timeout;

  async init(): Promise<void> {
    await fs.mkdir(config.uploadDir, { recursive: true, mode: 0o700 });
    await this.sweep();
    this.timer = setInterval(() => void this.sweep(), 30 * 60 * 1000);
    this.timer.unref();
  }

  private async sweep(): Promise<void> {
    const now = Date.now();
    for (const record of [...this.records.values()]) {
      const age = now - Date.parse(record.createdAt);
      if (Number.isFinite(age) && age > config.uploadTtlMs) {
        await this.remove(record.id);
      }
    }
    const entries = await fs.readdir(config.uploadDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(config.uploadDir, entry.name);
      try {
        const stat = await fs.stat(full);
        if (now - stat.mtimeMs > config.uploadTtlMs) {
          await fs.rm(full, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    }
  }

  private usage(uid: number): { count: number; bytes: number } {
    let count = 0;
    let bytes = 0;
    for (const record of this.records.values()) {
      if (record.uid !== uid) continue;
      count += 1;
      bytes += record.size;
    }
    return { count, bytes };
  }

  assertQuota(uid: number): void {
    const usage = this.usage(uid);
    if (usage.count >= MAX_PENDING_UPLOADS_PER_USER) {
      throw new UploadError("UPLOAD_QUOTA", "待处理的上传文件过多，请先转换或等待过期", 429);
    }
    if (usage.bytes >= MAX_PENDING_BYTES_PER_USER) {
      throw new UploadError("UPLOAD_QUOTA", "待处理的上传文件占用空间过多，请先转换或等待过期", 429);
    }
  }

  async save(
    uid: number,
    fileName: string,
    stream: NodeJS.ReadableStream & { destroy?: () => void },
  ): Promise<UploadRecord> {
    this.assertQuota(uid);
    const used = this.usage(uid).bytes;
    const id = newId();
    const dir = path.join(config.uploadDir, id);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const name = safeFileName(fileName, "book");
    const target = path.join(dir, name);

    let bytes = 0;
    let failure: UploadError | undefined;
    stream.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (!failure && bytes > config.maxUploadBytes) {
        failure = new UploadError(
          "FILE_TOO_LARGE",
          `文件超过 ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB 上限`,
          413,
        );
        stream.destroy?.();
        return;
      }
      if (!failure && bytes + used > MAX_PENDING_BYTES_PER_USER) {
        failure = new UploadError(
          "UPLOAD_QUOTA",
          "待处理的上传文件占用空间过多，请先转换或等待过期",
          429,
        );
        stream.destroy?.();
      }
    });

    try {
      await pipeline(stream, createWriteStream(target, { mode: 0o600, flags: "wx" }));
    } catch (err) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      if (failure) throw failure;
      throw new UploadError("UPLOAD_FAILED", `上传失败：${(err as Error).message}`, 400);
    }

    if (bytes > config.maxUploadBytes) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw new UploadError(
        "FILE_TOO_LARGE",
        `文件超过 ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB 上限`,
        413,
      );
    }
    if (bytes === 0) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw new UploadError("EMPTY_FILE", "上传的文件为空", 400);
    }

    let format;
    try {
      const detected = await detectBook(target, name);
      format = detected.format;
    } catch (err) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw new UploadError(
        "UNSUPPORTED_FORMAT",
        err instanceof Error ? err.message : "不支持的文件格式",
        415,
      );
    }

    const record: UploadRecord = {
      id,
      uid,
      path: target,
      name,
      size: bytes,
      format,
      createdAt: new Date().toISOString(),
    };
    this.records.set(id, record);
    return record;
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  get(id: string, uid: number): UploadRecord {
    const record = this.records.get(id);
    if (!record || record.uid !== uid) {
      throw new UploadError("UPLOAD_NOT_FOUND", "上传文件不存在或已过期", 404);
    }
    return record;
  }

  async remove(id: string): Promise<void> {
    const record = this.records.get(id);
    this.records.delete(id);
    const dir = record
      ? path.dirname(record.path)
      : path.join(config.uploadDir, path.basename(id));
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  async removeDirByPath(filePath: string): Promise<void> {
    await fs.rm(path.dirname(filePath), { recursive: true, force: true }).catch(() => undefined);
  }
}
