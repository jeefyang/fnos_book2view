import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyMultipart from "@fastify/multipart";
import { config } from "./config.js";
import { registerRoutes, type AppDeps } from "./http/routes.js";
import { getUser, AuthError } from "./http/identity.js";

function securityHeaders(app: FastifyInstance): void {
  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "same-origin");
    reply.header("X-Frame-Options", "SAMEORIGIN");
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    const type = reply.getHeader("content-type");
    if (typeof type === "string" && type.includes("text/html")) {
      reply.header(
        "Content-Security-Policy",
        [
          "default-src 'self'",
          "img-src 'self' data: blob:",
          "style-src 'self' 'unsafe-inline'",
          "script-src 'self'",
          "connect-src 'self'",
          "font-src 'self' data:",
          "frame-ancestors 'self'",
          "base-uri 'none'",
          "form-action 'self'",
        ].join("; "),
      );
    }
    return payload;
  });
}

export async function buildServer(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers["x-trim-userid"]',
          'req.headers["x-trim-username"]',
          "*.password",
          "TRIM_API_TOKEN",
        ],
        censor: "[redacted]",
      },
    },
    bodyLimit: 2 * 1024 * 1024,
    rewriteUrl(req) {
      const original = req.url || "/";
      const qIndex = original.indexOf("?");
      let pathname = qIndex >= 0 ? original.slice(0, qIndex) : original;
      const query = qIndex >= 0 ? original.slice(qIndex) : "";
      if (pathname === config.basePath) return "/__redirect_base" + query;
      if (pathname.startsWith(`${config.basePath}/`)) {
        pathname = pathname.slice(config.basePath.length) || "/";
        return pathname + query;
      }
      // Some fnOS gateway builds strip the prefix before proxying; accepting
      // root paths is safe because production only listens on the app socket.
      return pathname + query;
    },
  });

  await app.register(fastifyMultipart, {
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
      fields: 10,
      parts: 12,
    },
  });

  securityHeaders(app);

  app.addHook("onRequest", async (request) => {
    // Reject unauthenticated API calls early for clearer errors; public health
    // checks and static assets do not require a session.
    if (request.url.startsWith("/api/") && !request.url.startsWith("/api/health")) {
      getUser(request);
    }
  });

  app.get("/__redirect_base", async (request, reply) => {
    const queryIndex = (request.raw.url || "").indexOf("?");
    const query = queryIndex >= 0 ? request.raw.url!.slice(queryIndex) : "";
    return reply.redirect(`${config.basePath}/${query}`, 308);
  });

  app.all("/__gateway_blocked", async (_request, reply) =>
    reply.code(404).send({ error: { code: "NOT_FOUND", message: "接口不存在" } }),
  );

  await registerRoutes(app, deps);

  const indexFile = path.join(config.uiDir, "index.html");
  if (fs.existsSync(indexFile)) {
    await app.register(fastifyStatic, {
      root: config.uiDir,
      prefix: "/",
      index: ["index.html"],
      wildcard: true,
      cacheControl: false,
      setHeaders(res, filePath) {
        const relative = path.relative(config.uiDir, filePath).replace(/\\/g, "/");
        if (relative.startsWith("assets/")) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    });
  } else {
    app.log.warn({ uiDir: config.uiDir }, "UI directory not found; API-only mode");
  }

  return app;
}
