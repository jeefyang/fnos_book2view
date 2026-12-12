import fs from "node:fs/promises";
import path from "node:path";
import type { Stats } from "node:fs";
import { config } from "../config.js";
import { normalizeUserPath, isSubPath, PathError } from "../util/paths.js";
import { FnosOpenApi, FnosApiError, type AclResult } from "../fnos/openapi.js";

export class AccessError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 403,
  ) {
    super(message);
    this.name = "AccessError";
  }
}

const BOOK_EXT = /\.(pdf|epub|mobi|azw3?|fb2|cbz|cbr|txt)$/i;

function underVolume(p: string): boolean {
  return /^\/vol\d+(\/|$)/.test(p);
}

function underWorkspace(p: string): boolean {
  const root = path.resolve(process.cwd());
  return isSubPath(root, p);
}

function assertUserPathRoot(p: string): void {
  if (config.isProduction) {
    if (!underVolume(p)) throw new AccessError("PATH_NOT_ALLOWED", "只能访问存储空间中的文件");
    return;
  }
  if (!underVolume(p) && !underWorkspace(p) && !isSubPath(config.dataDir, p)) {
    throw new AccessError("PATH_NOT_ALLOWED", "本地开发模式只允许访问工作区或存储空间路径");
  }
}

export interface AuthorizedInput {
  path: string;
  stat: Stats;
}

export interface AuthorizedOutput {
  dir: string;
}

export class PathGuard {
  constructor(private readonly fnos: FnosOpenApi) {}

  private async acl(uid: number, paths: string[]): Promise<AclResult[]> {
    if (!this.fnos.isAvailable()) {
      if (config.isProduction) {
        throw new AccessError("FNOS_API_UNAVAILABLE", "飞牛文件授权服务不可用，请稍后重试", 503);
      }
      return paths.map((p) => ({ path: p, readable: true, writable: true, deletable: true }));
    }
    try {
      return await this.fnos.checkUserAcl(uid, paths);
    } catch (err) {
      if (err instanceof FnosApiError) {
        throw new AccessError("FNOS_API_FAILED", "无法检查文件权限，请稍后重试", 503);
      }
      throw err;
    }
  }

  async authorizeInput(uid: number, rawPath: string): Promise<AuthorizedInput> {
    let normalized: string;
    try {
      normalized = normalizeUserPath(rawPath);
    } catch (err) {
      if (err instanceof PathError) {
        throw new AccessError("INVALID_PATH", err.message, 400);
      }
      throw err;
    }
    assertUserPathRoot(normalized);
    if (!BOOK_EXT.test(normalized)) {
      throw new AccessError("UNSUPPORTED_FORMAT", "请选择 PDF/EPUB/MOBI/AZW3/FB2/CBZ/CBR/TXT 文件", 400);
    }
    if (isSubPath(config.dataDir, normalized) && !config.dev) {
      throw new AccessError("PATH_NOT_ALLOWED", "不能把应用内部文件作为输入");
    }

    let real: string;
    let stat: Stats;
    try {
      real = await fs.realpath(normalized);
      stat = await fs.stat(real);
    } catch {
      throw new AccessError("FILE_NOT_FOUND", "文件不存在或无法访问", 404);
    }
    if (!stat.isFile()) throw new AccessError("NOT_A_FILE", "请选择单个书籍文件", 400);
    if (stat.size <= 0) throw new AccessError("EMPTY_FILE", "文件为空", 400);
    if (stat.size > config.maxUploadBytes) {
      throw new AccessError(
        "FILE_TOO_LARGE",
        `文件超过 ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB 上限`,
        413,
      );
    }
    assertUserPathRoot(real);

    const [acl] = await this.acl(uid, [real]);
    if (!acl?.readable) {
      throw new AccessError("FILE_FORBIDDEN", "当前用户没有读取该文件的权限");
    }
    return { path: real, stat };
  }

  async authorizeInputDir(uid: number, rawPath: string): Promise<AuthorizedOutput> {
    let normalized: string;
    try {
      normalized = normalizeUserPath(rawPath);
    } catch (err) {
      if (err instanceof PathError) {
        throw new AccessError("INVALID_PATH", err.message, 400);
      }
      throw err;
    }
    assertUserPathRoot(normalized);
    if (isSubPath(config.dataDir, normalized) && !config.dev) {
      throw new AccessError("PATH_NOT_ALLOWED", "不能扫描应用内部目录");
    }

    let real: string;
    let stat: Stats;
    try {
      real = await fs.realpath(normalized);
      stat = await fs.stat(real);
    } catch {
      throw new AccessError("DIR_NOT_FOUND", "文件夹不存在或无法访问", 404);
    }
    if (!stat.isDirectory()) throw new AccessError("NOT_A_DIRECTORY", "请选择文件夹", 400);
    assertUserPathRoot(real);

    const [acl] = await this.acl(uid, [real]);
    if (!acl?.readable) {
      throw new AccessError("DIR_FORBIDDEN", "当前用户没有读取该文件夹的权限");
    }
    try {
      await fs.access(real, fs.constants.R_OK);
    } catch {
      throw new AccessError("DIR_NOT_READABLE", "应用没有读取该文件夹的权限，请在文件选择器中授权");
    }
    if (this.fnos.isAvailable()) {
      const folders = await this.fnos.getUserAccessibleFolders(uid).catch(() => [] as string[]);
      const allowed = await Promise.all(
        folders.map(async (folder) => {
          try {
            return isSubPath(await fs.realpath(folder), real);
          } catch {
            return false;
          }
        }),
      );
      if (!allowed.some(Boolean)) {
        throw new AccessError(
          "DIR_NOT_AUTHORIZED",
          "该目录尚未授权给应用，请重新通过文件选择器选择",
        );
      }
    }
    return { dir: real };
  }

  async authorizeOutputDir(uid: number, rawPath: string): Promise<AuthorizedOutput> {
    let normalized: string;
    try {
      normalized = normalizeUserPath(rawPath);
    } catch (err) {
      if (err instanceof PathError) {
        throw new AccessError("INVALID_PATH", err.message, 400);
      }
      throw err;
    }
    assertUserPathRoot(normalized);
    if (isSubPath(config.dataDir, normalized)) {
      throw new AccessError("PATH_NOT_ALLOWED", "不能输出到应用内部目录");
    }

    let real: string;
    let stat: Stats;
    try {
      real = await fs.realpath(normalized);
      stat = await fs.stat(real);
    } catch {
      throw new AccessError("DIR_NOT_FOUND", "输出目录不存在或无法访问", 404);
    }
    if (!stat.isDirectory()) throw new AccessError("NOT_A_DIRECTORY", "请选择输出文件夹", 400);
    assertUserPathRoot(real);

    const [acl] = await this.acl(uid, [real]);
    if (!acl?.writable) {
      throw new AccessError("DIR_NOT_WRITABLE", "当前用户没有写入该目录的权限");
    }
    try {
      await fs.access(real, fs.constants.W_OK);
    } catch {
      throw new AccessError("DIR_NOT_WRITABLE", "应用没有写入该目录的权限，请在文件选择器中授权");
    }

    const folders = await this.fnos
      .getUserAccessibleFolders(uid)
      .catch(() => [] as string[]);
    if (this.fnos.isAvailable()) {
      const allowed = await Promise.all(
        folders.map(async (folder) => {
          try {
            const realFolder = await fs.realpath(folder);
            return isSubPath(realFolder, real);
          } catch {
            return false;
          }
        }),
      );
      if (!allowed.some(Boolean)) {
        throw new AccessError(
          "DIR_NOT_AUTHORIZED",
          "该目录尚未授权给应用，请重新通过文件选择器选择",
        );
      }
    }
    return { dir: real };
  }

  async semanticPaths(paths: string[], language: string): Promise<Map<string, string>> {
    if (!this.fnos.isAvailable()) {
      return new Map(paths.map((p) => [p, p]));
    }
    try {
      return await this.fnos.convertPaths(paths, language);
    } catch {
      return new Map(paths.map((p) => [p, p]));
    }
  }
}
