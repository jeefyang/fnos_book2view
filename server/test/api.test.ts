import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { config } from "../src/config.js";
import { JobStore } from "../src/jobs/store.js";
import { UploadManager } from "../src/jobs/uploads.js";
import { FnosOpenApi } from "../src/fnos/openapi.js";
import { PathGuard } from "../src/security/paths.js";
import { JobManager } from "../src/jobs/manager.js";
import { buildServer } from "../src/server.js";
import type { Job } from "../../shared/types.js";

let app: FastifyInstance;
let manager: JobManager;
let uploads: UploadManager;
let store: JobStore;

const fixture = (name: string) => path.resolve("test/fixtures", name);
const auth = { "x-book2view": "1" };

async function waitForJob(id: string): Promise<Job> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const response = await app.inject({ method: "GET", url: `/api/jobs/${id}` });
    expect(response.statusCode).toBe(200);
    const job = (response.json() as { job: Job }).job;
    if (job.status === "done" || job.status === "error" || job.status === "canceled") return job;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`job ${id} did not finish`);
}

beforeAll(async () => {
  await fs.rm(config.dataDir, { recursive: true, force: true });
  await fs.mkdir(config.dataDir, { recursive: true });
  store = new JobStore(path.join(config.dataDir, "jobs.json"), 50);
  await store.init();
  uploads = new UploadManager();
  await uploads.init();
  const fnos = new FnosOpenApi();
  const guard = new PathGuard(fnos);
  manager = new JobManager(store, uploads, guard, fnos);
  await manager.init();
  app = await buildServer({ manager, uploads, guard, fnos, store });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await manager.shutdown();
  await store.flush();
  await fs.rm(config.dataDir, { recursive: true, force: true });
});

describe("HTTP API", () => {
  it("serves config behind the fnOS gateway prefix", async () => {
    const response = await app.inject({ method: "GET", url: "/app/book2view/api/config" });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { user: { uid: number }; formats: string[] };
    expect(body.user.uid).toBe(1);
    expect(body.formats).toContain("pdf");
    expect(body.formats).toContain("azw3");
  });

  it("redirects the bare gateway path to a trailing slash", async () => {
    const response = await app.inject({ method: "GET", url: "/app/book2view" });
    expect(response.statusCode).toBe(308);
    expect(response.headers.location).toBe("/app/book2view/");
  });

  it("isolates jobs by gateway user", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/jobs",
      headers: { "x-trim-userid": "2", "x-trim-username": "other" },
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { jobs: Job[] }).jobs).toEqual([]);
  });

  it("rejects traversal and unsupported inputs", async () => {
    const traversal = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: auth,
      payload: { input: { path: "/vol1/../etc/passwd" } },
    });
    expect(traversal.statusCode).toBe(400);

    const unsupported = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: auth,
      payload: { input: { path: path.resolve("package.json") } },
    });
    expect(unsupported.statusCode).toBe(400);
  });

  it("creates a job from a path, serves pages and deletes it", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: auth,
      payload: {
        input: { path: fixture("sample.pdf") },
        options: { width: 600, quality: 80 },
      },
    });
    expect(created.statusCode).toBe(201);
    const job = (created.json() as { job: Job }).job;
    expect(job.status).toBe("queued");

    const finished = await waitForJob(job.id);
    expect(finished.status, JSON.stringify(finished.error)).toBe("done");
    expect(finished.output?.pageCount).toBe(3);
    expect(finished.output?.zipBytes).toBeUndefined();
    expect(finished.output?.zip).toBeUndefined();

    const page = await app.inject({ method: "GET", url: `/api/jobs/${job.id}/pages/1` });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toBe("image/jpeg");
    expect(page.rawPayload.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));

    const forbidden = await app.inject({
      method: "GET",
      url: `/api/jobs/${job.id}/pages/1`,
      headers: { "x-trim-userid": "2", "x-trim-username": "other" },
    });
    expect(forbidden.statusCode).toBe(404);

    const malformedPage = await app.inject({
      method: "GET",
      url: `/api/jobs/${job.id}/pages/1abc`,
      headers: auth,
    });
    expect(malformedPage.statusCode).toBe(404);

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/jobs/${job.id}`,
      headers: auth,
    });
    expect(removed.statusCode).toBe(204);
    await expect(fs.stat(finished.output!.dir!)).rejects.toBeTruthy();
  });

  it("creates a zip-only job", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: auth,
      payload: {
        input: { path: fixture("sample.pdf") },
        options: { width: 600, keepPages: false, zip: true },
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const job = (created.json() as { job: Job }).job;
    const finished = await waitForJob(job.id);
    expect(finished.status, JSON.stringify(finished.error)).toBe("done");
    expect(finished.output?.zipBytes).toBeGreaterThan(0);
    expect(finished.output?.zip).toBeTruthy();

    const page = await app.inject({ method: "GET", url: `/api/jobs/${job.id}/pages/1` });
    expect(page.statusCode).toBe(404);

    const zip = await app.inject({ method: "GET", url: `/api/jobs/${job.id}/download` });
    expect(zip.statusCode).toBe(200);
    expect(zip.headers["content-type"]).toBe("application/zip");
    expect(zip.rawPayload.subarray(0, 2).toString("latin1")).toBe("PK");

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/jobs/${job.id}`,
      headers: auth,
    });
    expect(removed.statusCode).toBe(204);
    await expect(fs.stat(finished.output!.zip!)).rejects.toBeTruthy();
  });

  it("converts to WebP and serves it with the right type", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: auth,
      payload: {
        input: { path: fixture("sample.pdf") },
        options: { width: 400, imageFormat: "webp", pageRange: "1" },
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const job = (created.json() as { job: Job }).job;
    const finished = await waitForJob(job.id);
    expect(finished.status, JSON.stringify(finished.error)).toBe("done");
    expect(finished.output?.pageCount).toBe(1);

    const page = await app.inject({ method: "GET", url: `/api/jobs/${job.id}/pages/1` });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toBe("image/webp");
    expect(page.rawPayload.subarray(0, 4).toString("ascii")).toBe("RIFF");
    await app.inject({ method: "DELETE", url: `/api/jobs/${job.id}`, headers: auth });
  });

  it("rejects invalid job options synchronously", async () => {
    for (const options of [
      { zip: false, keepPages: false },
      { zip: true, keepPages: true },
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/jobs",
        headers: auth,
        payload: {
          input: { path: fixture("sample.pdf") },
          options,
        },
      });
      expect(response.statusCode).toBe(400);
      expect((response.json() as { error: { code: string } }).error.code).toBe("INVALID_OPTIONS");
    }
  });

  it("returns 400 rather than 500 for malformed request bodies", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/jobs/missing/cancel",
      headers: { ...auth, "content-type": "application/json" },
      payload: "",
    });
    expect(response.statusCode).toBe(400);
  });

  it("uploads a book and converts it", async () => {
    const pdf = await fs.readFile(fixture("sample.pdf"));
    const boundary = "----book2viewtest";
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="upload.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
      ),
      pdf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const upload = await app.inject({
      method: "POST",
      url: "/api/uploads",
      headers: { ...auth, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(upload.statusCode, upload.body).toBe(201);
    const uploaded = (upload.json() as { upload: { id: string; format: string } }).upload;
    expect(uploaded.format).toBe("pdf");

    const created = await app.inject({
      method: "POST",
      url: "/api/jobs",
      headers: auth,
      payload: {
        input: { uploadId: uploaded.id },
        options: { width: 600, pageRange: "1" },
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const job = (created.json() as { job: Job }).job;
    const finished = await waitForJob(job.id);
    expect(finished.status, JSON.stringify(finished.error)).toBe("done");
    expect(finished.output?.pageCount).toBe(1);
  });

  it("inspects authorizable paths", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/paths/inspect",
      headers: auth,
      payload: { path: fixture("sample.epub"), kind: "input" },
    });
    // sample.epub does not exist; use the real EPUB name instead.
    expect(response.statusCode).toBe(404);

    const ok = await app.inject({
      method: "POST",
      url: "/api/paths/inspect",
      headers: auth,
      payload: { path: fixture("frankenstein.epub"), kind: "input" },
    });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { format: string }).format).toBe("epub");
  });
});
