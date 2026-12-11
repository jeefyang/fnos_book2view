import fs from "node:fs";
import http from "node:http";
import { config } from "../config.js";

export interface AclResult {
  path: string;
  readable: boolean;
  writable: boolean;
  deletable: boolean;
}

export class FnosApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "FnosApiError";
  }
}

interface TrimResponse<T> {
  reqId?: string;
  code: number;
  msg?: string;
  data?: T;
}

function post(
  body: string,
  token: string,
  timeoutMs: number,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: config.trimSocket,
        path: "/api/v1/trimapp",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          Authorization: `Bearer ${token}`,
          "User-Agent": config.userAgent,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1024 * 1024) {
            res.destroy(new Error("response too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf8") });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (err) => reject(new FnosApiError("FNOS_UNAVAILABLE", `飞牛 API 不可用：${err.message}`)));
    req.write(body);
    req.end();
  });
}

const folderCache = new Map<number, { at: number; paths: string[] }>();
const FOLDER_CACHE_MS = 20_000;

export class FnosOpenApi {
  isAvailable(): boolean {
    // Read the token each time: it can rotate after reinstall or re-registration.
    const token = process.env.TRIM_API_TOKEN || config.trimToken;
    if (!token) return false;
    try {
      return fs.existsSync(config.trimSocket);
    } catch {
      return false;
    }
  }

  private async call<T>(req: string, data: Record<string, unknown>): Promise<T> {
    const token = process.env.TRIM_API_TOKEN || config.trimToken;
    if (!token) throw new FnosApiError("FNOS_UNAVAILABLE", "飞牛开放 API 未就绪");
    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const body = JSON.stringify({ reqId, req, appName: config.appName, data });
    let response: { status: number; body: string };
    try {
      response = await post(body, token, 8000);
    } catch (err) {
      if (err instanceof FnosApiError) throw err;
      throw new FnosApiError("FNOS_UNAVAILABLE", `飞牛 API 请求失败：${(err as Error).message}`);
    }
    if (response.status < 200 || response.status >= 300) {
      throw new FnosApiError("FNOS_HTTP_ERROR", `飞牛 API 返回 HTTP ${response.status}`, response.status);
    }
    let parsed: TrimResponse<T>;
    try {
      parsed = JSON.parse(response.body) as TrimResponse<T>;
    } catch {
      throw new FnosApiError("FNOS_BAD_RESPONSE", "飞牛 API 返回了无法解析的数据");
    }
    if (parsed.code !== 0) {
      throw new FnosApiError(
        "FNOS_API_ERROR",
        `飞牛 API 调用失败（${parsed.code}）：${parsed.msg || req}`,
      );
    }
    return parsed.data as T;
  }

  async getUserAccessibleFolders(uid: number, useCache = true): Promise<string[]> {
    const now = Date.now();
    const cached = folderCache.get(uid);
    if (useCache && cached && now - cached.at < FOLDER_CACHE_MS) return cached.paths;
    const data = await this.call<{ paths?: string[] }>("trim.file.getUserAccessibleFolders", { uid });
    const paths = Array.isArray(data?.paths) ? data.paths.filter((p) => typeof p === "string") : [];
    folderCache.set(uid, { at: now, paths });
    return paths;
  }

  async checkUserAcl(uid: number, paths: string[]): Promise<AclResult[]> {
    if (paths.length === 0) return [];
    const data = await this.call<AclResult[]>("trim.file.checkUserACL", { uid, path: paths });
    if (!Array.isArray(data)) return [];
    return data.map((item) => ({
      path: String(item.path || ""),
      readable: item.readable === true,
      writable: item.writable === true,
      deletable: item.deletable === true,
    }));
  }

  async convertPaths(paths: string[], language: string): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (paths.length === 0) return result;
    const data = await this.call<{ status?: number; result?: { path: string; semanticPath: string }[] }>(
      "trim.file.convertPath",
      { path: paths, language },
    );
    if (data?.status !== 0 || !Array.isArray(data.result)) return result;
    for (const item of data.result) {
      if (typeof item.path === "string" && typeof item.semanticPath === "string") {
        result.set(item.path, item.semanticPath);
      }
    }
    return result;
  }

  invalidate(uid?: number): void {
    if (uid == null) folderCache.clear();
    else folderCache.delete(uid);
  }
}
