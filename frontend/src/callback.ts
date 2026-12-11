import { TrimApp } from "@trimjs/web-app";

interface AuthResult {
  at: number;
  status?: string;
  error?: string;
  path?: string[];
  state?: string;
  method?: string;
  appName?: string;
}

function basePath(): string {
  return import.meta.env.BASE_URL;
}

function showError(message: string): void {
  const title = document.getElementById("title");
  const text = document.getElementById("message");
  if (title) title.textContent = "授权未完成";
  if (text) {
    text.textContent = message;
    text.className = "error";
  }
}

async function main(): Promise<void> {
  try {
    const sdk = new TrimApp({ appName: "book2view" });
    const result = sdk.parseAppAuthCallback(window.location.href) as AuthResult | null;
    let pending: { kind?: string; state?: string; at?: number } | null = null;
    try {
      pending = JSON.parse(sessionStorage.getItem("b2v_auth_pending") || "null");
    } catch {
      pending = null;
    }

    if (!result) {
      showError("没有收到飞牛文件授权结果，请返回应用重试。");
      return;
    }
    if (!pending?.state || !result.state || pending.state !== result.state) {
      showError("授权状态校验失败，请返回应用重新选择文件。");
      return;
    }

    const payload = {
      at: Date.now(),
      status: result.status || "cancel",
      error: result.error,
      path: Array.isArray(result.path) ? result.path : [],
      state: result.state || pending?.state,
    };
    localStorage.setItem("b2v_auth_result", JSON.stringify(payload));
    const base = basePath();
    window.location.replace(base);
  } catch (err) {
    showError(err instanceof Error ? err.message : "处理授权结果时出错，请返回应用重试。");
  }
}

void main();
