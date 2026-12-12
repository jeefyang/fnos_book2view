import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import { constants as fsConstants, createWriteStream } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Worker } from "node:worker_threads";
import { config } from "../config.js";
import { JobStore, type JobRecord } from "./store.js";
import { UploadManager } from "./uploads.js";
import { PathGuard, AccessError } from "../security/paths.js";
import { FnosOpenApi } from "../fnos/openapi.js";
import { detectBook } from "../conversion/detect.js";
import type { EngineRequest, EngineResult, EngineProgress } from "../conversion/engine.js";
import {
  type CreateJobRequest,
  type Job,
  type JobOptions,
  type UserInfo,
} from "../../../shared/types.js";
import { newId, outputBaseName, safeStem, isSubPath } from "../util/paths.js";

export class JobError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
  ) {
    super(message);
    this.name = "JobError";
  }
}

export interface NormalizedOptions extends JobOptions {
  password?: string;
}

const DEFAULTS: JobOptions = {
  imageFormat: "jpeg",
  width: 1240,
  quality: 90,
  grayscale: false,
  pageRange: "",
  output: "source",
  keepPages: true,
  zip: false,
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizeOptions(input: Partial<JobOptions> & { password?: string } = {}): NormalizedOptions {
  const imageFormat =
    input.imageFormat === "png" ? "png" : input.imageFormat === "webp" ? "webp" : "jpeg";
  const output =
    input.output === "custom"
      ? "custom"
      : input.output === "source"
        ? "source"
        : "library";
  const pageRange = typeof input.pageRange === "string" ? input.pageRange.trim() : "";
  if (pageRange.length > 200) throw new JobError("INVALID_OPTIONS", "页码范围过长");
  const password = typeof input.password === "string" ? input.password : "";
  if (password.length > 200) throw new JobError("INVALID_OPTIONS", "密码过长");
  if (output === "custom" && (!input.outputPath || typeof input.outputPath !== "string")) {
    throw new JobError("INVALID_OPTIONS", "请选择自定义输出目录");
  }
  const keepPages = input.keepPages !== false;
  const zip = input.zip === true;
  if (keepPages === zip) {
    throw new JobError("INVALID_OPTIONS", "请选择输出图片文件夹或 ZIP 压缩包（二选一）");
  }
  const width =
    input.width != null && Number(input.width) === 0
      ? 0
      : clampInt(input.width, DEFAULTS.width, config.minWidth, config.maxWidth);
  return {
    imageFormat,
    width,
    quality: clampInt(input.quality, DEFAULTS.quality, 50, 100),
    grayscale: input.grayscale === true,
    pageRange,
    output,
    outputPath: output === "custom" ? input.outputPath : undefined,
    keepPages,
    zip,
    password: password || undefined,
  };
}

export function publicJob(record: JobRecord): Job {
  return {
    id: record.id,
    uid: record.uid,
    username: record.username,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    status: record.status,
    stage: record.stage,
    progress: record.progress,
    input: record.input,
    options: {
      imageFormat: record.options.imageFormat,
      width: record.options.width,
      quality: record.options.quality,
      grayscale: record.options.grayscale,
      pageRange: record.options.pageRange,
      output: record.options.output,
      outputPath: record.options.outputPath,
      keepPages: record.options.keepPages,
      zip: record.options.zip,
    },
    output: record.output,
    error: record.error,
  };
}

interface RunningJob {
  worker: Worker;
  timeout: NodeJS.Timeout;
  hardKill?: NodeJS.Timeout;
  cancelRequested: boolean;
  lastPersist: number;
  settled: boolean;
}

async function removePaths(paths: string[]): Promise<void> {
  for (const target of paths) {
    await fs.rm(target, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function findAvailableOutput(
  baseDir: string,
  displayName: string,
  keepPages: boolean,
): Promise<{ dir: string; zip: string }> {
  const stem = outputBaseName(displayName);
  for (let i = 1; i < 1000; i += 1) {
    const name = i === 1 ? stem : `${stem}-${i}`;
    const dir = path.join(baseDir, name);
    const zip = `${dir}.zip`;
    const target = keepPages ? dir : zip;
    const exists = await fs
      .stat(target)
      .then(() => true)
      .catch(() => false);
    if (!exists) return { dir: keepPages ? dir : baseDir, zip };
  }
  throw new JobError("OUTPUT_CONFLICT", "输出名称重复过多，请修改书名后重试", 409);
}

export class JobManager extends EventEmitter {
  private running = new Map<string, RunningJob>();
  private starting = new Set<string>();
  private startTasks = new Set<Promise<void>>();
  private queued: string[] = [];
  private secrets = new Map<string, string>();
  private closed = false;

  constructor(
    private readonly store: JobStore,
    private readonly uploads: UploadManager,
    private readonly guard: PathGuard,
    private readonly fnos: FnosOpenApi,
  ) {
    super();
  }

  async init(): Promise<void> {
    for (const record of this.store.all()) {
      if (record.status === "queued") {
        record.status = "error";
        record.stage = "error";
        record.error = { code: "SERVICE_RESTART", message: "服务重启导致任务中断，请重新创建任务" };
      }
      if (record.status === "error" && record.error?.code === "SERVICE_RESTART") {
        if (record.uploadId) {
          await this.uploads.remove(record.uploadId);
          record.uploadId = undefined;
        }
        await this.cleanupOutputs(record);
      }
      await this.removeZipTemps(record.output?.zip);
    }
    await this.store.flush();
  }

  list(uid: number): Job[] {
    return this.store.listByUid(uid).map(publicJob);
  }

  get(id: string, uid: number): Job {
    const record = this.store.get(id);
    if (!record || record.uid !== uid) throw new JobError("JOB_NOT_FOUND", "任务不存在", 404);
    return publicJob(record);
  }

  private record(id: string, uid: number): JobRecord {
    const record = this.store.get(id);
    if (!record || record.uid !== uid) throw new JobError("JOB_NOT_FOUND", "任务不存在", 404);
    return record;
  }

  async create(user: UserInfo, request: CreateJobRequest, language = "zh-CN"): Promise<Job> {
    if (this.closed) throw new JobError("SHUTTING_DOWN", "服务正在停止", 503);
    const options = normalizeOptions(request.options || {});

    const hasUpload = typeof request.input?.uploadId === "string" && request.input.uploadId.length > 0;
    const hasPath = typeof request.input?.path === "string" && request.input.path.length > 0;
    if (hasUpload === hasPath) {
      throw new JobError("INVALID_INPUT", "请选择一本书（上传文件或飞牛路径二选一）", 400);
    }

    let sourcePath: string;
    let sourceName: string;
    let size: number;
    let format;
    let source: "upload" | "fnos";
    let uploadId: string | undefined;
    let sourceStat: { dev: number; ino: number; size: number } | undefined;

    if (hasUpload) {
      const upload = this.uploads.get(request.input!.uploadId!, user.uid);
      sourcePath = upload.path;
      sourceName = upload.name;
      size = upload.size;
      uploadId = upload.id;
      source = "upload";
      try {
        format = (await detectBook(sourcePath, sourceName)).format;
        const stat = await fs.stat(sourcePath);
        sourceStat = { dev: stat.dev, ino: stat.ino, size: stat.size };
      } catch (err) {
        throw new JobError(
          "UNSUPPORTED_FORMAT",
          err instanceof Error ? err.message : "不支持的文件格式",
          415,
        );
      }
    } else {
      const authorized = await this.guard.authorizeInput(user.uid, request.input!.path!);
      sourcePath = authorized.path;
      sourceName = path.basename(authorized.path);
      size = authorized.stat.size;
      source = "fnos";
      sourceStat = {
        dev: authorized.stat.dev,
        ino: authorized.stat.ino,
        size: authorized.stat.size,
      };
      try {
        format = (await detectBook(sourcePath, sourceName)).format;
      } catch (err) {
        throw new JobError(
          "UNSUPPORTED_FORMAT",
          err instanceof Error ? err.message : "不支持的文件格式",
          415,
        );
      }
    }

    const id = newId();
    const displayName = safeStem(
      typeof request.name === "string" && request.name.trim()
        ? request.name
        : sourceName,
      "book",
    );

    let baseDir: string;
    let libraryOutput: boolean;
    if (options.output === "custom") {
      const dir = await this.guard.authorizeOutputDir(user.uid, options.outputPath!);
      baseDir = dir.dir;
      libraryOutput = false;
    } else if (options.output === "source" && source === "fnos") {
      try {
        const dir = await this.guard.authorizeOutputDir(user.uid, path.dirname(sourcePath));
        baseDir = dir.dir;
        libraryOutput = false;
      } catch {
        // The book may live in a read-only folder; fall back to the app share.
        baseDir = config.libraryDir;
        libraryOutput = true;
        await fs.mkdir(baseDir, { recursive: true, mode: 0o700 });
      }
    } else {
      baseDir = config.libraryDir;
      libraryOutput = true;
      await fs.mkdir(baseDir, { recursive: true, mode: 0o700 });
    }

    const { dir, zip } = await findAvailableOutput(baseDir, displayName, options.keepPages);

    const now = new Date().toISOString();
    const record: JobRecord = {
      id,
      uid: user.uid,
      username: user.username,
      createdAt: now,
      updatedAt: now,
      status: "queued",
      stage: "queued",
      progress: { percent: 0, current: 0, total: 0, stage: "queued", message: "排队中" },
      input: { name: sourceName, size, format, source },
      options: {
        imageFormat: options.imageFormat,
        width: options.width,
        quality: options.quality,
        grayscale: options.grayscale,
        pageRange: options.pageRange,
        output: options.output,
        outputPath: options.outputPath,
        keepPages: options.keepPages,
        zip: options.zip,
      },
      sourcePath,
      sourceDev: sourceStat?.dev,
      sourceIno: sourceStat?.ino,
      sourceSize: sourceStat?.size,
      uploadId,
      ownsOutput: true,
      libraryOutput,
      language,
      createdPaths: [],
      output: {
        dir,
        zip,
        pageCount: 0,
        width: 0,
        height: 0,
        bytes: 0,
      },
    };
    if (options.password) this.secrets.set(id, options.password);

    await this.store.put(record);
    this.queued.push(id);
    this.broadcast(record);
    this.pump();
    return publicJob(record);
  }

  async cancel(id: string, uid: number): Promise<Job> {
    const record = this.record(id, uid);
    if (record.status === "done" || record.status === "error" || record.status === "canceled") {
      throw new JobError("JOB_FINISHED", "任务已经结束", 409);
    }
    this.secrets.delete(id);
    if (record.status === "queued") {
      this.queued = this.queued.filter((jobId) => jobId !== id);
      const updated = await this.store.patch(id, {
        status: "canceled",
        stage: "canceled",
        progress: { percent: 0, current: 0, total: 0, stage: "canceled", message: "已取消" },
      });
      await this.cleanupOutputs(updated!);
      if (record.uploadId) await this.uploads.remove(record.uploadId);
      this.broadcast(updated!);
      return publicJob(updated!);
    }

    const running = this.running.get(id);
    if (running && !running.cancelRequested) {
      running.cancelRequested = true;
      running.worker.postMessage({ type: "cancel" });
      running.hardKill = setTimeout(() => {
        void this.terminateAsError(id, "CANCEL_TIMEOUT", "取消任务超时，已强制结束");
      }, 8000);
    }
    const current = this.store.get(id) || record;
    return publicJob(current);
  }

  async remove(id: string, uid: number): Promise<void> {
    const record = this.record(id, uid);
    if (record.status === "running" || record.status === "queued") {
      throw new JobError("JOB_RUNNING", "请先取消正在进行的任务", 409);
    }
    this.queued = this.queued.filter((jobId) => jobId !== id);
    this.secrets.delete(id);
    await this.cleanupOutputs(record);
    if (record.uploadId) await this.uploads.remove(record.uploadId);
    await this.store.remove(id);
    await fs.rm(path.join(config.tmpDir, id), { recursive: true, force: true }).catch(() => undefined);
    this.emit("removed", { id, uid });
  }

  async cleanupPruned(records: JobRecord[]): Promise<void> {
    for (const record of records) {
      this.secrets.delete(record.id);
      await this.cleanupOutputs(record);
      if (record.uploadId) await this.uploads.remove(record.uploadId);
      this.emit("removed", { id: record.id, uid: record.uid });
    }
  }

  private async removeZipTemps(zipPath?: string): Promise<void> {
    if (!zipPath) return;
    const parent = path.dirname(zipPath);
    const prefix = `${path.basename(zipPath)}.tmp-`;
    const entries = await fs.readdir(parent).catch(() => [] as string[]);
    await Promise.all(
      entries
        .filter((name) => name.startsWith(prefix))
        .map((name) => fs.rm(path.join(parent, name), { force: true }).catch(() => undefined)),
    );
  }

  private async cleanupOutputs(record: JobRecord): Promise<void> {
    await this.removeZipTemps(record.output?.zip);
    await removePaths(record.createdPaths);
    await fs.rm(path.join(config.tmpDir, record.id), { recursive: true, force: true }).catch(() => undefined);
  }

  private pump(): void {
    if (this.closed) return;
    while (this.running.size + this.starting.size < config.concurrency && this.queued.length > 0) {
      const id = this.queued.shift()!;
      const record = this.store.get(id);
      if (!record || record.status !== "queued") continue;
      this.starting.add(id);
      const task = this.start(record).finally(() => {
        this.starting.delete(id);
        this.startTasks.delete(task);
        this.pump();
      });
      this.startTasks.add(task);
    }
  }

  private async start(record: JobRecord): Promise<void> {
    try {
      await this.startWorker(record);
    } catch (err) {
      const current = this.store.get(record.id);
      if (!current || current.status !== "queued") return;
      if (!(err instanceof JobError || err instanceof AccessError)) {
        console.error("book2view: failed to start job", err);
      }
      const message =
        err instanceof JobError || err instanceof AccessError
          ? err.message
          : "无法启动转换，请稍后重试";
      await this.failStart(record.id, message);
    }
  }

  private async failStart(id: string, message: string): Promise<void> {
    const record = this.store.get(id);
    if (!record) return;
    if (record.status !== "queued") {
      await fs.rm(path.join(config.tmpDir, id), { recursive: true, force: true }).catch(() => undefined);
      return;
    }
    this.secrets.delete(id);
    await this.cleanupOutputs(record);
    const updated = await this.store.patch(id, {
      status: "error",
      stage: "error",
      error: { code: "START_FAILED", message: message.slice(0, 500) },
      progress: { percent: 0, current: 0, total: 0, stage: "error", message: "转换失败" },
    });
    if (record.uploadId) await this.uploads.remove(record.uploadId);
    if (updated) this.broadcast(updated);
  }

  private async snapshotInput(record: JobRecord, workDir: string): Promise<string> {
    if (record.input.source === "upload") return record.sourcePath;

    const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0);
    const handle = await fs.open(record.sourcePath, flags);
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) {
        throw new AccessError("NOT_A_FILE", "源文件不是普通文件", 400);
      }
      if (
        record.sourceDev != null &&
        (stat.dev !== record.sourceDev ||
          stat.ino !== record.sourceIno ||
          stat.size !== record.sourceSize)
      ) {
        throw new AccessError("FILE_CHANGED", "文件在排队期间发生变化，请重新选择", 409);
      }

      // Resolve the already-open file, then verify the ACL for that exact
      // inode. Keeping the handle open closes the symlink-swap window.
      let real: string;
      try {
        real = await fs.realpath(`/proc/self/fd/${handle.fd}`);
      } catch {
        real = await fs.realpath(record.sourcePath);
      }
      const authorized = await this.guard.authorizeInput(record.uid, real);
      if (authorized.stat.dev !== stat.dev || authorized.stat.ino !== stat.ino) {
        throw new AccessError("FILE_CHANGED", "文件在排队期间发生变化，请重新选择", 409);
      }

      const ext = path.extname(record.sourcePath).toLowerCase().slice(0, 10);
      const snapshot = path.join(workDir, `source${ext || ".bin"}`);
      await pipeline(
        handle.createReadStream({ autoClose: false }),
        createWriteStream(snapshot, { mode: 0o600, flags: "wx" }),
      );
      return snapshot;
    } finally {
      await handle.close().catch(() => undefined);
    }
  }

  private async prepareOutput(record: JobRecord): Promise<void> {
    const keepPages = record.options.keepPages;
    let dir = record.output!.dir;
    let zip = record.output!.zip!;
    let base = keepPages ? path.dirname(dir) : dir;

    if (record.options.output === "custom") {
      const authorized = await this.guard.authorizeOutputDir(record.uid, base);
      if (path.resolve(authorized.dir) !== path.resolve(base)) {
        throw new AccessError("OUTPUT_CHANGED", "输出目录发生变化，请重新选择", 409);
      }
    } else if (record.libraryOutput) {
      await fs.mkdir(config.libraryDir, { recursive: true, mode: 0o700 });
      const real = await fs.realpath(base).catch(() => null);
      if (!real || path.resolve(real) !== path.resolve(await fs.realpath(config.libraryDir).catch(() => ""))) {
        throw new AccessError("OUTPUT_CHANGED", "默认输出目录发生变化，请稍后重试", 409);
      }
    } else {
      const authorized = await this.guard.authorizeOutputDir(record.uid, base);
      if (path.resolve(authorized.dir) !== path.resolve(base)) {
        throw new AccessError("OUTPUT_CHANGED", "原书目录发生变化，请重新选择", 409);
      }
    }

    const name = keepPages ? path.basename(dir) : path.basename(zip, ".zip");
    const exists = await fs
      .stat(keepPages ? dir : zip)
      .then(() => true)
      .catch(() => false);
    if (exists) {
      const next = await findAvailableOutput(base, name, keepPages);
      dir = next.dir;
      zip = next.zip;
      base = keepPages ? path.dirname(dir) : dir;
      record.output = { ...record.output!, dir, zip };
    }

    if (keepPages) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          await fs.mkdir(dir, { mode: 0o700 });
          break;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 999) {
            throw new JobError("OUTPUT_CONFLICT", "输出目录已存在，请重试", 409);
          }
          const next = await findAvailableOutput(base, path.basename(dir), true);
          dir = next.dir;
          zip = next.zip;
          record.output = { ...record.output!, dir, zip };
        }
      }
      record.createdPaths = [dir];
    } else {
      // Reserve the archive name before the worker starts; two batch jobs can
      // otherwise pick the same free name and race on the final rename.
      for (let attempt = 0; ; attempt += 1) {
        try {
          const handle = await fs.open(zip, "wx", 0o600);
          await handle.close();
          break;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 999) {
            throw new JobError("OUTPUT_CONFLICT", "输出文件已存在，请重试", 409);
          }
          const next = await findAvailableOutput(base, path.basename(zip, ".zip"), false);
          zip = next.zip;
          record.output = { ...record.output!, dir: next.dir, zip };
        }
      }
      record.createdPaths = [zip];
    }
  }

  private async startWorker(record: JobRecord): Promise<void> {
    if (this.closed) {
      throw new JobError("SHUTTING_DOWN", "服务正在停止", 503);
    }
    const workDir = path.join(config.tmpDir, record.id);
    await fs.mkdir(workDir, { recursive: true, mode: 0o700 });
    const sourcePath = await this.snapshotInput(record, workDir);

    const queued = this.store.get(record.id);
    if (!queued || queued.status !== "queued") {
      await this.cleanupOutputs(record);
      return;
    }
    await this.prepareOutput(record);

    // Re-check after the awaits above: cancel may have won the race while the
    // source was being snapshotted or the output folder was created.
    const current = this.store.get(record.id);
    if (!current || current.status !== "queued" || this.closed) {
      await this.cleanupOutputs(record);
      return;
    }

    const password = this.secrets.get(record.id);
    this.secrets.delete(record.id);

    const request: EngineRequest = {
      jobId: record.id,
      sourcePath,
      sourceName: record.input.name,
      format: record.input.format,
      workDir,
      outputDir: record.options.keepPages
        ? record.output!.dir
        : path.join(workDir, "pages"),
      zipPath: record.output!.zip!,
      options: { ...record.options, password },
      maxPages: config.maxPages,
      maxTextChars: config.maxTextChars,
      language: record.language,
    };

    const workerPath = path.resolve(
      process.env.BOOK2VIEW_WORKER || path.join(process.cwd(), "dist", "worker.js"),
    );
    const worker = new Worker(workerPath, {
      workerData: { request },
      execArgv: workerPath.endsWith(".ts") ? ["--import", "tsx"] : [],
      resourceLimits: { maxOldGenerationSizeMb: 1024 },
    });

    const running: RunningJob = {
      worker,
      timeout: setTimeout(() => {
        void this.terminateAsError(record.id, "TIMEOUT", "转换超时，请缩小页码范围或降低输出宽度后重试");
      }, config.jobTimeoutMs),
      cancelRequested: false,
      lastPersist: Date.now(),
      settled: false,
    };
    this.running.set(record.id, running);

    const updated = await this.store.patch(record.id, {
      status: "running",
      stage: "preparing",
      progress: { percent: 1, current: 0, total: 0, stage: "preparing", message: "正在启动转换" },
    });
    if (updated) this.broadcast(updated);

    worker.on("message", (message: Record<string, unknown>) => {
      void this.onWorkerMessage(record.id, message);
    });
    worker.on("error", (err) => {
      void this.fail(record.id, "WORKER_ERROR", `转换进程异常：${err.message}`);
    });
    worker.on("exit", (code) => {
      if (running.settled) return;
      // Give queued IPC messages (done/error/canceled) a chance to be handled
      // before treating a clean exit as unexpected.
      setTimeout(() => {
        if (running.settled) return;
        if (code !== 0) {
          void this.fail(record.id, "WORKER_EXIT", `转换进程意外退出（${code}）`);
        } else {
          void this.fail(record.id, "WORKER_EXIT", "转换进程意外结束");
        }
      }, 400);
    });
  }

  private async onWorkerMessage(id: string, message: Record<string, unknown>): Promise<void> {
    const running = this.running.get(id);
    if (!running) return;
    const type = message.type;
    if (type === "progress") {
      const record = this.store.get(id);
      if (!record || record.status !== "running") return;
      const progress = message.progress as EngineProgress;
      const persist = Date.now() - running.lastPersist > 1500;
      if (persist) running.lastPersist = Date.now();
      const updated = await this.store.patch(
        id,
        {
          status: "running",
          stage: progress.stage,
          progress: {
            percent: Math.max(0, Math.min(100, progress.percent)),
            current: progress.current,
            total: progress.total,
            stage: progress.stage,
            message: progress.message,
          },
        },
        persist,
      );
      if (updated) this.broadcast(updated);
      return;
    }
    if (type === "done") {
      await this.succeed(id, message.result as EngineResult);
      return;
    }
    if (type === "error") {
      await this.fail(id, String(message.code || "CONVERSION_FAILED"), String(message.message || "转换失败"));
      return;
    }
    if (type === "canceled") {
      await this.canceled(id);
    }
  }

  private settle(id: string): RunningJob | undefined {
    const running = this.running.get(id);
    if (!running) return undefined;
    running.settled = true;
    clearTimeout(running.timeout);
    if (running.hardKill) clearTimeout(running.hardKill);
    this.running.delete(id);
    return running;
  }

  private async succeed(id: string, result: EngineResult): Promise<void> {
    const running = this.settle(id);
    if (!running) return;
    await running.worker.terminate().catch(() => undefined);
    this.secrets.delete(id);

    const record = this.store.get(id);
    if (!record || record.status === "done" || record.status === "error" || record.status === "canceled") {
      return;
    }
    const zip = result.zipBytes != null ? record.output!.zip : undefined;
    const semantic = await this.guard.semanticPaths(
      [record.output!.dir, ...(zip ? [zip] : [])],
      record.language,
    );
    const updated = await this.store.patch(id, {
      status: "done",
      stage: "done",
      progress: { percent: 100, current: result.pageCount, total: result.pageCount, stage: "done", message: "转换完成" },
      output: {
        dir: record.output!.dir,
        zip,
        semanticDir: semantic.get(record.output!.dir),
        semanticZip: zip ? semantic.get(zip) : undefined,
        pageCount: result.pageCount,
        width: result.width,
        height: result.height,
        bytes: result.bytes,
        zipBytes: result.zipBytes,
      },
    });
    if (record.uploadId) await this.uploads.remove(record.uploadId);
    await fs.rm(path.join(config.tmpDir, id), { recursive: true, force: true }).catch(() => undefined);
    if (updated) this.broadcast(updated);
    this.pump();
  }

  private async fail(id: string, code: string, message: string): Promise<void> {
    const running = this.settle(id);
    if (!running) return;
    await running.worker.terminate().catch(() => undefined);
    this.secrets.delete(id);
    const record = this.store.get(id);
    if (!record || record.status === "done" || record.status === "error" || record.status === "canceled") {
      return;
    }
    await this.cleanupOutputs(record);
    const updated = await this.store.patch(id, {
      status: "error",
      stage: "error",
      error: { code, message: message.slice(0, 500) },
      progress: { percent: 0, current: record.progress.current, total: record.progress.total, stage: "error", message: "转换失败" },
    });
    if (record.uploadId) await this.uploads.remove(record.uploadId);
    if (updated) this.broadcast(updated);
    this.pump();
  }

  private async canceled(id: string): Promise<void> {
    const running = this.settle(id);
    if (!running) return;
    await running.worker.terminate().catch(() => undefined);
    this.secrets.delete(id);
    const record = this.store.get(id);
    if (!record || record.status === "done" || record.status === "error" || record.status === "canceled") {
      return;
    }
    await this.cleanupOutputs(record);
    const updated = await this.store.patch(id, {
      status: "canceled",
      stage: "canceled",
      progress: { percent: 0, current: record.progress.current, total: record.progress.total, stage: "canceled", message: "已取消" },
    });
    if (record.uploadId) await this.uploads.remove(record.uploadId);
    if (updated) this.broadcast(updated);
    this.pump();
  }

  private async terminateAsError(id: string, code: string, message: string): Promise<void> {
    const running = this.running.get(id);
    const record = this.store.get(id);
    if (!record || record.status !== "running") return;
    const wasCanceled = running?.cancelRequested === true || code === "CANCEL_TIMEOUT";
    if (running) {
      running.cancelRequested = true;
      running.settled = true;
      clearTimeout(running.timeout);
      if (running.hardKill) clearTimeout(running.hardKill);
      this.running.delete(id);
      await running.worker.terminate().catch(() => undefined);
    }
    this.secrets.delete(id);
    await this.cleanupOutputs(record);
    const updated = await this.store.patch(id, {
      status: wasCanceled ? "canceled" : "error",
      stage: wasCanceled ? "canceled" : "error",
      error: wasCanceled ? undefined : { code, message },
      progress: {
        percent: 0,
        current: record.progress.current,
        total: record.progress.total,
        stage: wasCanceled ? "canceled" : "error",
        message: wasCanceled ? "已取消" : "转换失败",
      },
    });
    if (record.uploadId) await this.uploads.remove(record.uploadId);
    if (updated) this.broadcast(updated);
    this.pump();
  }

  private broadcast(record: JobRecord): void {
    this.emit("job", publicJob(record));
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    this.queued = [];
    await Promise.allSettled([...this.startTasks]);
    const ids = [...this.running.keys()];
    for (const id of ids) {
      const running = this.running.get(id);
      if (!running) continue;
      running.settled = true;
      clearTimeout(running.timeout);
      if (running.hardKill) clearTimeout(running.hardKill);
      this.running.delete(id);
      await running.worker.terminate().catch(() => undefined);
      this.secrets.delete(id);
      const record = this.store.get(id);
      if (record) {
        await this.cleanupOutputs(record);
        if (record.uploadId) await this.uploads.remove(record.uploadId);
        await this.store.patch(id, {
          status: "error",
          stage: "error",
          error: { code: "SERVICE_STOPPED", message: "服务停止，任务已中断" },
          progress: { percent: 0, current: record.progress.current, total: record.progress.total, stage: "error", message: "服务停止" },
        });
      }
    }
    this.secrets.clear();
    await this.store.flush();
  }
}

export function isPathInLibrary(target: string): boolean {
  return isSubPath(config.libraryDir, target);
}
