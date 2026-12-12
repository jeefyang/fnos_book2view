import { ref, shallowRef } from "vue";
import { TrimApp } from "@trimjs/web-app";

const ACCEPT = [".pdf", ".epub", ".mobi", ".azw", ".azw3", ".fb2", ".cbz", ".cbr", ".txt"];
const SIDEBAR = ["myFiles", "otherShare", "external", "favorites"] as const;

export type PickerKind = "input" | "output" | "scan";

export interface PickedPaths {
  paths: string[];
  redirecting?: false;
}

export interface AuthRedirect {
  redirecting: true;
}

const sdk = shallowRef<TrimApp | null>(null);
const ready = ref(false);
const available = ref(false);
const standalone = ref(false);
const hostTheme = ref<"light" | "dark" | null>(null);
const hostLanguage = ref<string | null>(null);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = window.setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

function redirectUri(): string {
  const base = import.meta.env.BASE_URL;
  return `${window.location.origin}${base}callback.html`;
}

function newState(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function initTrim(): Promise<void> {
  if (ready.value) return;
  const isLocalDeveloperHost = ["localhost", "127.0.0.1", "::1", ""].includes(
    window.location.hostname,
  );
  try {
    const instance = new TrimApp({ appName: "book2view" });
    sdk.value = instance;
    await withTimeout(instance.ready(), 2200, undefined);
    standalone.value = Boolean(instance.isStandaloneWeb);
    if (isLocalDeveloperHost) {
      available.value = false;
      standalone.value = true;
      return;
    }
    const config = await withTimeout(instance.getPlatformConfig(), 1800, null);
    if (config) {
      hostTheme.value = config.theme;
      hostLanguage.value = config.language || null;
      available.value = true;
    } else {
      available.value = !standalone.value;
    }
  } catch {
    available.value = false;
    standalone.value = true;
  } finally {
    ready.value = true;
    try {
      await sdk.value?.setTitle("书页工坊");
    } catch {
      // page title is cosmetic
    }
    if (sdk.value && sdk.value.isWeb === true && sdk.value.isStandaloneWeb === false) {
      void sdk.value
        .$on?.("os/theme", (theme: string) => {
          if (theme === "dark" || theme === "light") hostTheme.value = theme;
        })
        .catch(() => undefined);
      void sdk.value
        .$on?.("os/language", (language: string) => {
          hostLanguage.value = language;
        })
        .catch(() => undefined);
    }
  }
}

function rememberPending(kind: PickerKind, state: string): void {
  try {
    sessionStorage.setItem("b2v_auth_pending", JSON.stringify({ kind, state, at: Date.now() }));
  } catch {
    // ignore storage failures
  }
}

async function pickWithRedirect(kind: PickerKind): Promise<AuthRedirect> {
  if (!sdk.value) throw new Error("飞牛应用环境尚未就绪");
  const state = newState();
  rememberPending(kind, state);
  const method = "pickUserFile";
  const params =
    kind === "input"
      ? {
          appName: "book2view",
          directory: false,
          accept: ACCEPT,
          sidebarGroup: [...SIDEBAR],
          redirectUri: redirectUri(),
          state,
        }
      : {
          appName: "book2view",
          directory: true,
          sidebarGroup: [...SIDEBAR],
          redirectUri: redirectUri(),
          state,
        };
  await sdk.value.openAppAuth(method, params, { target: "_self" });
  return { redirecting: true };
}

export async function pickBookPath(): Promise<PickedPaths | AuthRedirect> {
  if (!sdk.value) throw new Error("飞牛文件选择器不可用，请改用上传文件");
  if (sdk.value.isStandaloneWeb) return pickWithRedirect("input");
  const result = await sdk.value.pickUserFile({
    directory: false,
    multiple: false,
    accept: ACCEPT,
    sidebarGroup: [...SIDEBAR],
    title: "选择一本书",
    okText: "选择此书",
  });
  if (!result) throw new Error("未取得飞牛授权结果");
  if (result.code !== 0) throw new Error(result.msg || "飞牛文件选择失败");
  return { paths: Array.isArray(result.data) ? result.data : [] };
}

export async function pickOutputDir(): Promise<PickedPaths | AuthRedirect> {
  if (!sdk.value) throw new Error("飞牛文件夹选择器不可用，请改用应用库输出");
  if (sdk.value.isStandaloneWeb) return pickWithRedirect("output");
  const result = await sdk.value.pickUserFile({
    directory: true,
    multiple: false,
    sidebarGroup: [...SIDEBAR],
    title: "选择输出目录",
    okText: "使用此目录",
  });
  if (!result) throw new Error("未取得飞牛授权结果");
  if (result.code !== 0) throw new Error(result.msg || "飞牛目录选择失败");
  return { paths: Array.isArray(result.data) ? result.data : [] };
}

export async function pickFolderPath(): Promise<PickedPaths | AuthRedirect> {
  if (!sdk.value) throw new Error("飞牛文件夹选择器不可用");
  if (sdk.value.isStandaloneWeb) return pickWithRedirect("scan");
  const result = await sdk.value.pickUserFile({
    directory: true,
    multiple: false,
    sidebarGroup: [...SIDEBAR],
    title: "选择书籍文件夹",
    okText: "扫描此文件夹",
  });
  if (!result) throw new Error("未取得飞牛授权结果");
  if (result.code !== 0) throw new Error(result.msg || "飞牛文件夹选择失败");
  return { paths: Array.isArray(result.data) ? result.data : [] };
}

export async function openFolder(path: string): Promise<boolean> {
  if (!sdk.value) return false;
  try {
    await sdk.value.openFileManager(path);
    return true;
  } catch {
    return false;
  }
}

export interface AuthResult {
  kind: PickerKind;
  status: "success" | "cancel" | "error";
  paths: string[];
  error?: string;
}

/** Read and clear the result stored by callback.ts after a standalone auth redirect. */
export function consumeAuthResult(): AuthResult | null {
  let rawPending: string | null = null;
  let rawResult: string | null = null;
  try {
    rawPending = sessionStorage.getItem("b2v_auth_pending");
    rawResult = localStorage.getItem("b2v_auth_result");
    if (rawResult) localStorage.removeItem("b2v_auth_result");
    if (rawPending) sessionStorage.removeItem("b2v_auth_pending");
  } catch {
    return null;
  }
  if (!rawPending || !rawResult) return null;
  try {
    const pending = JSON.parse(rawPending) as { kind: PickerKind; state: string; at: number };
    const result = JSON.parse(rawResult) as {
      at: number;
      state?: string;
      status?: string;
      error?: string;
      path?: string[];
    };
    if (Date.now() - result.at > 10 * 60 * 1000) return null;
    if (pending.state !== result.state) return null;
    return {
      kind: pending.kind,
      status:
        result.status === "success" ? "success" : result.status === "error" ? "error" : "cancel",
      paths: Array.isArray(result.path) ? result.path : [],
      error: result.error,
    };
  } catch {
    return null;
  }
}

export function trimState() {
  return {
    ready,
    available,
    standalone,
    hostTheme,
    hostLanguage,
  };
}

export { sleep };
