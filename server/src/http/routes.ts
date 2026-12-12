import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { config, widthPresets } from "../config.js";
import { JobManager, JobError } from "../jobs/manager.js";
import { UploadManager, UploadError } from "../jobs/uploads.js";
import { JobStore } from "../jobs/store.js";
import { FnosOpenApi } from "../fnos/openapi.js";
import { PathGuard, AccessError } from "../security/paths.js";
import { getUser, requestLanguage, assertCsrf, AuthError } from "./identity.js";
import { detectBook, isBookFileName } from "../conversion/detect.js";
import { pageFileName } from "../util/paths.js";
import {
  BOOK_FORMATS,
  FORMAT_LABELS,
  type PublicConfig,
} from "../../../shared/types.js";

const CreateJobSchema = z
  .object({
    input: z
      .object({
        uploadId: z.string().uuid().optional(),
        path: z.string().min(1).max(4096).optional(),
      })
      .strict(),
    name: z.string().max(120).optional(),
    options: z
      .object({
        imageFormat: z.enum(["jpeg", "png", "webp"]).optional(),
        width: z.number().int().min(0).max(4000).optional(),
        quality: z.number().int().min(50).max(100).optional(),
        grayscale: z.boolean().optional(),
        pageRange: z.string().max(200).optional(),
        output: z.enum(["source", "library", "custom"]).optional(),
        outputPath: z.string().max(4096).optional(),
        keepPages: z.boolean().optional(),
        zip: z.boolean().optional(),
        password: z.string().max(200).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const InspectSchema = z
  .object({
    path: z.string().min(1).max(4096),
    kind: z.enum(["input", "output"]),
  })
  .strict();

const ScanSchema = z.object({ path: z.string().min(1).max(4096) }).strict();

const BatchCreateSchema = z
  .object({
    inputs: z
      .array(z.object({ path: z.string().min(1).max(4096) }).strict())
      .min(1)
      .max(300),
    options: CreateJobSchema.shape.options,
  })
  .strict();

function errorPayload(code: string, message: string) {
  return { error: { code, message } };
}

function handleError(reply: FastifyReply, err: unknown) {
  if (err instanceof AuthError || err instanceof JobError || err instanceof AccessError || err instanceof UploadError) {
    return reply.code(err.statusCode).send(errorPayload(err.code, err.message));
  }
  if (err instanceof z.ZodError) {
    return reply.code(400).send(errorPayload("INVALID_REQUEST", err.issues[0]?.message || "请求参数无效"));
  }
  reply.log.error({ err }, "request failed");
  return reply.code(500).send(errorPayload("INTERNAL_ERROR", "服务器内部错误"));
}

function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

interface SseClient {
  uid: number;
  reply: FastifyReply;
  timer: NodeJS.Timeout;
}

const rateBuckets = new Map<string, { at: number; count: number }>();
function rateLimit(key: string, limit: number, windowMs = 60_000): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.at > windowMs) {
    rateBuckets.set(key, { at: now, count: 1 });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

export interface AppDeps {
  manager: JobManager;
  uploads: UploadManager;
  guard: PathGuard;
  fnos: FnosOpenApi;
  store: JobStore;
}

export async function registerRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { manager, uploads, guard, fnos } = deps;
  const sseClients = new Set<SseClient>();
  const sseCounts = new Map<number, number>();

  manager.on("job", (job) => {
    const data = `event: job\ndata: ${JSON.stringify(job)}\n\n`;
    for (const client of sseClients) {
      if (client.uid === job.uid && client.reply.raw.writableLength < 1024 * 1024) {
        try {
          client.reply.raw.write(data);
        } catch {
          // The close handler removes dead clients.
        }
      }
    }
  });
  manager.on("removed", (payload: { id: string; uid: number }) => {
    const data = `event: removed\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      if (client.uid === payload.uid && client.reply.raw.writableLength < 1024 * 1024) {
        try {
          client.reply.raw.write(data);
        } catch {
          // The close handler removes dead clients.
        }
      }
    }
  });

  app.get("/api/health", async () => ({
    ok: true,
    app: config.appName,
    version: config.version,
  }));

  app.get("/api/config", async (request) => {
    const user = getUser(request);
    const body: PublicConfig = {
      appName: config.appName,
      version: config.version,
      basePath: config.basePath,
      user,
      fnos: {
        gateway: config.isProduction,
        apiAvailable: fnos.isAvailable(),
      },
      formats: [...BOOK_FORMATS],
      formatLabels: FORMAT_LABELS,
      defaults: {
        imageFormat: "jpeg",
        width: 1240,
        quality: 90,
        grayscale: false,
        pageRange: "",
        output: "source",
        keepPages: true,
        zip: false,
      },
      limits: {
        maxUploadBytes: config.maxUploadBytes,
        maxPages: config.maxPages,
        minWidth: config.minWidth,
        maxWidth: config.maxWidth,
        concurrency: config.concurrency,
      },
      widthPresets: [...widthPresets],
    };
    return body;
  });

  app.get("/api/jobs", async (request) => {
    const user = getUser(request);
    return { jobs: manager.list(user.uid) };
  });

  app.get<{ Params: { id: string } }>("/api/jobs/:id", async (request) => {
    const user = getUser(request);
    return { job: manager.get(request.params.id, user.uid) };
  });

  app.post("/api/jobs", async (request, reply) => {
    const user = getUser(request);
    assertCsrf(request);
    if (!rateLimit(`create:${user.uid}`, 30)) {
      return reply.code(429).send(errorPayload("RATE_LIMITED", "操作过于频繁，请稍后再试"));
    }
    const parsed = CreateJobSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(errorPayload("INVALID_REQUEST", parsed.error.issues[0]?.message || "请求参数无效"));
    }
    const job = await manager.create(user, parsed.data, requestLanguage(request));
    return reply.code(201).send({ job });
  });

  app.post<{ Params: { id: string } }>("/api/jobs/:id/cancel", async (request) => {
    const user = getUser(request);
    assertCsrf(request);
    return { job: await manager.cancel(request.params.id, user.uid) };
  });

  app.post("/api/jobs/batch", async (request, reply) => {
    const user = getUser(request);
    assertCsrf(request);
    if (!rateLimit(`batch:${user.uid}`, 5)) {
      return reply.code(429).send(errorPayload("RATE_LIMITED", "批量任务提交过于频繁，请稍后再试"));
    }
    const parsed = BatchCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send(errorPayload("INVALID_REQUEST", parsed.error.issues[0]?.message || "请求参数无效"));
    }
    const language = requestLanguage(request);
    const jobs = [];
    const errors: { path: string; code: string; message: string }[] = [];
    for (const input of parsed.data.inputs) {
      try {
        jobs.push(
          await manager.create(user, { input: { path: input.path }, options: parsed.data.options }, language),
        );
      } catch (err) {
        const code = err instanceof JobError || err instanceof AccessError ? err.code : "CREATE_FAILED";
        const message =
          err instanceof JobError || err instanceof AccessError
            ? err.message
            : "创建任务失败，请稍后重试";
        errors.push({ path: input.path, code, message });
      }
    }
    return reply.code(201).send({ jobs, errors });
  });

  app.post("/api/paths/scan", async (request, reply) => {
    const user = getUser(request);
    assertCsrf(request);
    if (!rateLimit(`scan:${user.uid}`, 10)) {
      return reply.code(429).send(errorPayload("RATE_LIMITED", "扫描过于频繁，请稍后再试"));
    }
    const parsed = ScanSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send(errorPayload("INVALID_REQUEST", "文件夹路径无效"));
    }
    const dir = await guard.authorizeInputDir(user.uid, parsed.data.path);
    const entries = await fsp.readdir(dir.dir, { withFileTypes: true }).catch(() => []);
    const candidates = entries
      .filter((entry) => entry.isFile() && isBookFileName(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    const truncated = candidates.length > 300;
    const selected = candidates.slice(0, 300);
    const books: { name: string; path: string; size: number; format: string }[] = [];
    for (const entry of selected) {
      const full = path.join(dir.dir, entry.name);
      try {
        const stat = await fsp.stat(full);
        if (!stat.isFile() || stat.size <= 0) continue;
        const detected = await detectBook(full, entry.name);
        books.push({ name: entry.name, path: full, size: stat.size, format: detected.format });
      } catch {
        // Skip files that are unreadable or not actually books.
      }
    }
    const semantic = await guard.semanticPaths(
      [dir.dir, ...books.map((book) => book.path)],
      requestLanguage(request),
    );
    return {
      dir: dir.dir,
      semanticDir: semantic.get(dir.dir) || dir.dir,
      total: candidates.length,
      truncated,
      books: books.map((book) => ({
        ...book,
        semanticPath: semantic.get(book.path) || book.path,
      })),
    };
  });

  app.delete<{ Params: { id: string } }>("/api/jobs/:id", async (request, reply) => {
    const user = getUser(request);
    assertCsrf(request);
    await manager.remove(request.params.id, user.uid);
    return reply.code(204).send();
  });

  app.get<{ Params: { id: string } }>("/api/jobs/:id/download", async (request, reply) => {
    const user = getUser(request);
    const job = manager.get(request.params.id, user.uid);
    if (job.status !== "done" || !job.output?.zip) {
      return reply.code(404).send(errorPayload("ZIP_NOT_FOUND", "压缩包不存在"));
    }
    const zipPath = job.output.zip;
    let stat;
    try {
      stat = await fsp.stat(zipPath);
    } catch {
      return reply.code(404).send(errorPayload("ZIP_NOT_FOUND", "压缩包已被移动或删除"));
    }
    const name = `${path.basename(zipPath)}`;
    reply
      .header("Content-Type", "application/zip")
      .header("Content-Length", String(stat.size))
      .header("Content-Disposition", contentDisposition(name))
      .header("Cache-Control", "private, no-store");
    return reply.send(fs.createReadStream(zipPath));
  });

  app.get<{ Params: { id: string; page: string } }>(
    "/api/jobs/:id/pages/:page",
    async (request, reply) => {
      const user = getUser(request);
      const job = manager.get(request.params.id, user.uid);
      const rawPage = request.params.page;
      if (!/^[1-9]\d{0,5}$/.test(rawPage)) {
        return reply.code(404).send(errorPayload("PAGE_NOT_FOUND", "页面不存在"));
      }
      const page = Number(rawPage);
      if (!job.options.keepPages || !job.output || page > job.output.pageCount) {
        return reply.code(404).send(errorPayload("PAGE_NOT_FOUND", "页面不存在"));
      }
      const ext = job.options.imageFormat === "png" ? "png" : job.options.imageFormat === "webp" ? "webp" : "jpg";
      if (!job.output.dir) return reply.code(404).send(errorPayload("PAGE_NOT_FOUND", "页面不存在"));
      const file = path.join(job.output.dir, pageFileName(page - 1, job.options.imageFormat));
      let stat;
      try {
        stat = await fsp.stat(file);
      } catch {
        return reply.code(404).send(errorPayload("PAGE_NOT_FOUND", "页面文件已被移动或删除"));
      }
      reply
        .header(
          "Content-Type",
          ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg",
        )
        .header("Content-Length", String(stat.size))
        .header("Cache-Control", "private, max-age=3600");
      return reply.send(fs.createReadStream(file));
    },
  );

  app.get("/api/events", (request, reply) => {
    const user = getUser(request);
    const count = sseCounts.get(user.uid) || 0;
    if (count >= 4) {
      return reply.code(429).send(errorPayload("RATE_LIMITED", "实时连接过多，请关闭其他页面后重试"));
    }
    sseCounts.set(user.uid, count + 1);
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    reply.raw.write(`event: hello\ndata: ${JSON.stringify({ uid: user.uid })}\n\n`);
    const timer = setInterval(() => {
      try {
        if (reply.raw.writableLength < 1024 * 1024) {
          reply.raw.write(`: ping ${Date.now()}\n\n`);
        }
      } catch {
        // The close handler cleans up.
      }
    }, 25_000);
    const client: SseClient = { uid: user.uid, reply, timer };
    sseClients.add(client);
    request.raw.on("close", () => {
      clearInterval(timer);
      sseClients.delete(client);
      const remaining = (sseCounts.get(user.uid) || 1) - 1;
      if (remaining > 0) sseCounts.set(user.uid, remaining);
      else sseCounts.delete(user.uid);
    });
    return reply;
  });

  app.post("/api/uploads", async (request, reply) => {
    const user = getUser(request);
    assertCsrf(request);
    if (!rateLimit(`upload:${user.uid}`, 20)) {
      return reply.code(429).send(errorPayload("RATE_LIMITED", "上传过于频繁，请稍后再试"));
    }
    if (!request.isMultipart()) {
      return reply.code(400).send(errorPayload("INVALID_REQUEST", "请使用 multipart/form-data 上传"));
    }
    uploads.assertQuota(user.uid);
    const part = await request.file({ limits: { fileSize: config.maxUploadBytes, files: 1 } });
    if (!part) return reply.code(400).send(errorPayload("INVALID_REQUEST", "没有收到文件"));
    if (part.file.truncated) {
      // Drain the stream so fastify can finish the request cleanly.
      part.file.resume();
      return reply.code(413).send(errorPayload("FILE_TOO_LARGE", "文件超过上传上限"));
    }
    const record = await uploads.save(user.uid, part.filename, part.file);
    return reply.code(201).send({
      upload: {
        id: record.id,
        name: record.name,
        size: record.size,
        format: record.format,
      },
    });
  });

  app.post("/api/paths/inspect", async (request) => {
    const user = getUser(request);
    assertCsrf(request);
    const parsed = InspectSchema.safeParse(request.body);
    if (!parsed.success) throw new JobError("INVALID_REQUEST", "路径参数无效", 400);
    const language = requestLanguage(request);
    if (parsed.data.kind === "input") {
      const authorized = await guard.authorizeInput(user.uid, parsed.data.path);
      const detected = await detectBook(authorized.path, path.basename(authorized.path));
      const semantic = await guard.semanticPaths([authorized.path], language);
      return {
        ok: true,
        kind: "input",
        format: detected.format,
        name: path.basename(authorized.path),
        size: authorized.stat.size,
        semanticPath: semantic.get(authorized.path) || authorized.path,
      };
    }
    const dir = await guard.authorizeOutputDir(user.uid, parsed.data.path);
    const semantic = await guard.semanticPaths([dir.dir], language);
    return {
      ok: true,
      kind: "output",
      semanticPath: semantic.get(dir.dir) || dir.dir,
    };
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AuthError || err instanceof JobError || err instanceof AccessError || err instanceof UploadError) {
      return handleError(reply, err);
    }
    if ((err as { statusCode?: number }).statusCode === 413) {
      return reply.code(413).send(errorPayload("FILE_TOO_LARGE", "上传内容过大"));
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      return reply.code(status).send(errorPayload("INVALID_REQUEST", "请求内容无效"));
    }
    return handleError(reply, err);
  });

  app.setNotFoundHandler(async (request, reply) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return reply.code(404).send(errorPayload("NOT_FOUND", "接口不存在"));
    }
    if (request.url.startsWith("/api/")) {
      return reply.code(404).send(errorPayload("NOT_FOUND", "接口不存在"));
    }
    const indexPath = path.join(config.uiDir, "index.html");
    try {
      await fsp.access(indexPath);
    } catch {
      return reply.code(404).send(errorPayload("UI_NOT_BUILT", "前端尚未构建"));
    }
    reply.header("Cache-Control", "no-cache").type("text/html");
    return reply.send(fs.createReadStream(indexPath));
  });

  // Public helper used by tests and the dev UI.
  app.get("/api/_echo", async (request) => ({
    jobCount: manager.list(getUser(request).uid).length,
  }));
}
