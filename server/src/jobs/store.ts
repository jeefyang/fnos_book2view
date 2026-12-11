import fs from "node:fs/promises";
import path from "node:path";
import type { Job } from "../../../shared/types.js";

export interface JobRecord extends Job {
  sourcePath: string;
  sourceDev?: number;
  sourceIno?: number;
  sourceSize?: number;
  uploadId?: string;
  /** Absolute folder created by this job (for safe cleanup). */
  workDir?: string;
  /** True when the job created its output folder (library or custom). */
  ownsOutput: boolean;
  /** True when the output folder lives in the app library. */
  libraryOutput: boolean;
  /** UI language used for fnOS semantic paths. */
  language: string;
  /** Output paths created by this job, removed only when the user deletes it. */
  createdPaths: string[];
}

interface StoreFile {
  version: 1;
  jobs: JobRecord[];
}

export class JobStore {
  private records = new Map<string, JobRecord>();
  private writeChain: Promise<void> = Promise.resolve();
  private initialized = false;
  private pruneHandler?: (records: JobRecord[]) => void;

  constructor(
    private readonly filePath: string,
    private readonly limit: number,
  ) {}

  setPruneHandler(handler: (records: JobRecord[]) => void): void {
    this.pruneHandler = handler;
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    let parsed: StoreFile | null = null;
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      parsed = JSON.parse(raw) as StoreFile;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        const backup = `${this.filePath}.corrupt-${Date.now()}`;
        await fs.rename(this.filePath, backup).catch(() => undefined);
      }
    }

    const now = new Date().toISOString();
    for (const record of Array.isArray(parsed?.jobs) ? parsed.jobs : []) {
      if (!record || typeof record.id !== "string" || typeof record.uid !== "number") continue;
      if (record.status === "running" || record.status === "queued") {
        record.status = "error";
        record.stage = "error";
        record.error = {
          code: "SERVICE_RESTART",
          message: "服务重启导致任务中断，请重新创建任务",
        };
        record.progress = {
          percent: 0,
          current: record.progress?.current || 0,
          total: record.progress?.total || 0,
          stage: "error",
          message: "服务重启",
        };
        record.updatedAt = now;
      }
      this.records.set(record.id, record);
    }
    this.initialized = true;
    await this.prune();
    await this.flush();
  }

  get(id: string): JobRecord | undefined {
    return this.records.get(id);
  }

  listByUid(uid: number): JobRecord[] {
    return [...this.records.values()]
      .filter((record) => record.uid === uid)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  all(): JobRecord[] {
    return [...this.records.values()];
  }

  async put(record: JobRecord): Promise<void> {
    this.records.set(record.id, record);
    await this.prune();
    this.scheduleWrite();
  }

  async patch(id: string, patch: Partial<JobRecord>, persist = true): Promise<JobRecord | undefined> {
    const current = this.records.get(id);
    if (!current) return undefined;
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
    this.records.set(id, next);
    if (persist) this.scheduleWrite();
    return next;
  }

  async remove(id: string): Promise<JobRecord | undefined> {
    const record = this.records.get(id);
    if (!record) return undefined;
    this.records.delete(id);
    this.scheduleWrite();
    return record;
  }

  async flush(): Promise<void> {
    this.scheduleWrite();
    await this.writeChain;
  }

  private async prune(): Promise<void> {
    if (this.records.size <= this.limit) return;
    const sorted = [...this.records.values()].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const keep = new Set(
      sorted
        .filter((record) => record.status === "running" || record.status === "queued")
        .map((record) => record.id),
    );
    for (const record of sorted) {
      if (keep.size >= this.limit) break;
      keep.add(record.id);
    }
    for (const id of this.records.keys()) {
      if (!keep.has(id)) {
        const removed = this.records.get(id);
        this.records.delete(id);
        if (removed) this.pruneHandler?.([removed]);
      }
    }
  }

  private scheduleWrite(): void {
    if (!this.initialized) return;
    this.writeChain = this.writeChain
      .then(() => this.persist())
      .catch(() => undefined);
  }

  private async persist(): Promise<void> {
    const data: StoreFile = {
      version: 1,
      jobs: [...this.records.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
    const tmp = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
    await fs.writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
    await fs.rename(tmp, this.filePath);
  }
}
