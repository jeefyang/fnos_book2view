import fs from "node:fs/promises";
import path from "node:path";
import { config, ensureDirs } from "./config.js";
import { JobStore } from "./jobs/store.js";
import { UploadManager } from "./jobs/uploads.js";
import { FnosOpenApi } from "./fnos/openapi.js";
import { PathGuard } from "./security/paths.js";
import { JobManager } from "./jobs/manager.js";
import { buildServer } from "./server.js";

async function cleanTmp(): Promise<void> {
  const entries = await fs.readdir(config.tmpDir, { withFileTypes: true }).catch(() => []);
  const now = Date.now();
  for (const entry of entries) {
    const full = path.join(config.tmpDir, entry.name);
    try {
      const stat = await fs.stat(full);
      if (now - stat.mtimeMs > 60 * 60 * 1000) {
        await fs.rm(full, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
  }
}

async function main(): Promise<void> {
  ensureDirs();
  await cleanTmp();

  const store = new JobStore(config.jobsFile, config.historyLimit);
  const uploads = new UploadManager();
  const fnos = new FnosOpenApi();
  const guard = new PathGuard(fnos);
  const manager = new JobManager(store, uploads, guard, fnos);
  store.setPruneHandler((records) => void manager.cleanupPruned(records));

  await store.init();
  await uploads.init();
  await manager.init();

  const app = await buildServer({ manager, uploads, guard, fnos, store });

  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, "shutting down");
    try {
      await app.close();
    } catch (err) {
      app.log.warn({ err }, "http close failed");
    }
    await manager.shutdown().catch((err) => app.log.warn({ err }, "job shutdown failed"));
    uploads.shutdown();
    if (config.socketPath) await fs.rm(config.socketPath, { force: true }).catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    app.log.error({ reason }, "unhandled rejection");
  });

  if (config.socketPath) {
    await fs.rm(config.socketPath, { force: true }).catch(() => undefined);
    await fs.mkdir(path.dirname(config.socketPath), { recursive: true });
    const previousUmask = process.umask(0o077);
    try {
      await app.listen({ path: config.socketPath });
    } finally {
      process.umask(previousUmask);
    }
    try {
      await fs.chmod(config.socketPath, 0o660);
    } catch (err) {
      throw new Error(`无法设置应用 socket 权限：${(err as Error).message}`);
    }
    app.log.info(
      {
        socket: config.socketPath,
        basePath: config.basePath,
        data: config.dataDir,
        library: config.libraryDir,
        concurrency: config.concurrency,
      },
      "book2view listening on Unix socket",
    );
  } else {
    await app.listen({ port: config.port, host: config.host });
    app.log.info(
      {
        url: `http://${config.host}:${config.port}`,
        data: config.dataDir,
        library: config.libraryDir,
        dev: config.dev,
      },
      "book2view listening on TCP (development mode)",
    );
  }
}

main().catch((err) => {
  console.error(`book2view failed to start: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
