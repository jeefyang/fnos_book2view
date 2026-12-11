import { spawn } from "node:child_process";
import { context } from "esbuild";

const shared = {
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  packages: "external",
  sourcemap: true,
  logLevel: "info",
};

const ctx = await context({
  ...shared,
  entryPoints: ["src/conversion/worker.ts"],
  outfile: "dist/worker.js",
  plugins: [
    {
      name: "worker-rebuilt",
      setup(build) {
        build.onEnd((result) => {
          if (result.errors.length === 0) {
            console.log(`[dev] worker rebuilt ${new Date().toLocaleTimeString()}`);
          }
        });
      },
    },
  ],
});
await ctx.watch();

const child = spawn("npx", ["tsx", "watch", "src/index.ts"], {
  stdio: "inherit",
  env: { ...process.env, BOOK2VIEW_WORKER: "dist/worker.js" },
  shell: process.platform === "win32",
});

const shutdown = async (signal) => {
  child.kill(signal);
  await ctx.dispose().catch(() => undefined);
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
child.on("exit", async (code) => {
  await ctx.dispose().catch(() => undefined);
  process.exit(code ?? 0);
});
