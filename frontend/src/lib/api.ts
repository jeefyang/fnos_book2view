import type {
  Job,
  JobOptions,
  PublicConfig,
  UploadRecord,
} from "@shared/types";

const BASE = import.meta.env.BASE_URL;
const MARKER = "1";

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function language(): string {
  return navigator.language || "zh-CN";
}

export function apiUrl(path: string): string {
  return `${BASE}${path.replace(/^\/+/, "")}`;
}

export function pageUrl(jobId: string, page: number): string {
  return apiUrl(`api/jobs/${jobId}/pages/${page}`);
}

export function downloadUrl(jobId: string): string {
  return apiUrl(`api/jobs/${jobId}/download`);
}

async function parseError(response: Response): Promise<ApiError> {
  let code = `HTTP_${response.status}`;
  let message = `请求失败（${response.status}）`;
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    if (body?.error?.code) code = body.error.code;
    if (body?.error?.message) message = body.error.message;
  } catch {
    // ignore malformed error bodies
  }
  return new ApiError(code, message, response.status);
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 30_000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(apiUrl(path), {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "X-Book2View": MARKER,
        "X-Book2View-Lang": language(),
        ...(init.headers || {}),
      },
      credentials: "same-origin",
    });
    if (!response.ok) throw await parseError(response);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as Error).name === "AbortError") {
      throw new ApiError("TIMEOUT", "请求超时，请稍后重试", 0);
    }
    throw new ApiError("NETWORK_ERROR", "无法连接应用服务，请检查应用是否启动", 0);
  } finally {
    clearTimeout(timer);
  }
}

export async function getConfig(): Promise<PublicConfig> {
  return request<PublicConfig>("api/config");
}

export async function getJobs(): Promise<Job[]> {
  const data = await request<{ jobs: Job[] }>("api/jobs");
  return data.jobs;
}

export async function getJob(id: string): Promise<Job> {
  const data = await request<{ job: Job }>(`api/jobs/${id}`);
  return data.job;
}

export interface CreateJobPayload {
  input: { uploadId?: string; path?: string };
  name?: string;
  options: Partial<JobOptions> & { password?: string };
}

export async function createJob(payload: CreateJobPayload): Promise<Job> {
  const data = await request<{ job: Job }>("api/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return data.job;
}

export async function cancelJob(id: string): Promise<Job> {
  const data = await request<{ job: Job }>(`api/jobs/${id}/cancel`, { method: "POST" });
  return data.job;
}

export async function deleteJob(id: string): Promise<void> {
  await request<void>(`api/jobs/${id}`, { method: "DELETE" });
}

export async function inspectPath(
  path: string,
  kind: "input" | "output",
): Promise<{
  ok: boolean;
  kind: "input" | "output";
  format?: string;
  name?: string;
  size?: number;
  semanticPath: string;
}> {
  return request("api/paths/inspect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, kind }),
  });
}

export interface ScannedBook {
  name: string;
  path: string;
  size: number;
  format: string;
  semanticPath: string;
}

export async function scanFolder(path: string): Promise<{
  dir: string;
  semanticDir: string;
  total: number;
  truncated: boolean;
  books: ScannedBook[];
}> {
  return request("api/paths/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
}

export async function createJobsBatch(
  paths: string[],
  options: Partial<JobOptions> & { password?: string },
): Promise<{ jobs: Job[]; errors: { path: string; code: string; message: string }[] }> {
  return request("api/jobs/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ inputs: paths.map((path) => ({ path })), options }),
  });
}

export function uploadFile(
  file: File,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadRecord> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", apiUrl("api/uploads"));
    xhr.setRequestHeader("X-Book2View", MARKER);
    xhr.setRequestHeader("X-Book2View-Lang", language());
    xhr.setRequestHeader("Accept", "application/json");
    if (signal) {
      if (signal.aborted) {
        reject(new ApiError("ABORTED", "上传已取消", 0));
        return;
      }
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onerror = () => reject(new ApiError("NETWORK_ERROR", "上传失败，请检查网络连接", 0));
    xhr.onabort = () => reject(new ApiError("ABORTED", "上传已取消", 0));
    xhr.onload = () => {
      let body: unknown;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && body) {
        const data = body as { upload: UploadRecord };
        resolve(data.upload);
        return;
      }
      const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
      reject(
        new ApiError(
          error?.code || `HTTP_${xhr.status}`,
          error?.message || `上传失败（${xhr.status}）`,
          xhr.status,
        ),
      );
    };
    const form = new FormData();
    form.append("file", file, file.name);
    xhr.send(form);
  });
}

export { BASE as basePath };
