import type { FastifyRequest } from "fastify";
import { config } from "../config.js";
import type { UserInfo } from "../../../shared/types.js";

export class AuthError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 401,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

function headerValue(request: FastifyRequest, name: string): string {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] || "" : typeof value === "string" ? value : "";
}

export function getUser(request: FastifyRequest): UserInfo {
  if (config.isProduction && request.raw.socket?.remoteAddress) {
    throw new AuthError("GATEWAY_REQUIRED", "请从飞牛应用入口访问", 403);
  }

  const uidRaw = headerValue(request, "x-trim-userid");
  const username = headerValue(request, "x-trim-username");
  const isAdmin = headerValue(request, "x-trim-isadmin") === "true";

  if (uidRaw) {
    const uid = Number.parseInt(uidRaw, 10);
    if (!Number.isInteger(uid) || uid <= 0) {
      throw new AuthError("INVALID_USER", "无法识别当前飞牛用户", 401);
    }
    return {
      uid,
      username: username || `user-${uid}`,
      isAdmin,
    };
  }

  if (config.dev) {
    return {
      uid: config.devUid,
      username: config.devUsername,
      isAdmin: true,
    };
  }

  throw new AuthError("LOGIN_REQUIRED", "请先登录飞牛系统", 401);
}

export function requestLanguage(request: FastifyRequest): string {
  const explicit = headerValue(request, "x-book2view-lang");
  const accept = headerValue(request, "accept-language");
  const candidate = explicit || accept;
  if (!candidate) return "zh-CN";
  const lower = candidate.toLowerCase();
  if (lower.startsWith("en")) return "en-US";
  if (lower.startsWith("zh-tw") || lower.startsWith("zh-hk")) return "zh-TW";
  return "zh-CN";
}

export function assertCsrf(request: FastifyRequest): void {
  if (config.dev) return;
  const marker = headerValue(request, "x-book2view");
  if (marker !== "1") {
    throw new AuthError("CSRF_REJECTED", "请求缺少应用标记", 403);
  }
}
