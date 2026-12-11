import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 240_000,
    hookTimeout: 120_000,
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    env: {
      BOOK2VIEW_DATA: path.resolve("test/.data"),
      BOOK2VIEW_LIBRARY: path.resolve("test/.data/library"),
      BOOK2VIEW_UI: path.resolve("../app/ui"),
      BOOK2VIEW_DEV: "1",
      BOOK2VIEW_DEV_UID: "1",
      BOOK2VIEW_DEV_USERNAME: "tester",
      BOOK2VIEW_WORKER: path.resolve("dist/worker.js"),
      BOOK2VIEW_LOG_LEVEL: "silent",
      NODE_ENV: "test",
    },
  },
});
