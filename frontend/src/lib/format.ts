export function formatBytes(bytes: number | undefined | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatDate(iso: string | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const now = Date.now();
  const diff = now - date.getTime();
  if (diff >= 0 && diff < 60_000) return "刚刚";
  if (diff >= 0 && diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff >= 0 && diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  const pad = (n: number) => String(n).padStart(2, "0");
  return sameYear
    ? `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
    : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

export const STATUS_LABELS: Record<string, string> = {
  queued: "排队中",
  running: "转换中",
  done: "已完成",
  error: "失败",
  canceled: "已取消",
};

export const STAGE_LABELS: Record<string, string> = {
  queued: "等待开始",
  preparing: "准备文档",
  rendering: "渲染页面",
  packaging: "打包压缩",
  done: "完成",
  error: "出错",
  canceled: "已取消",
};

export function statusTone(status: string): "neutral" | "active" | "success" | "danger" {
  if (status === "running" || status === "queued") return "active";
  if (status === "done") return "success";
  if (status === "error") return "danger";
  return "neutral";
}

export function shortSemanticPath(path: string | undefined, max = 42): string {
  if (!path) return "";
  if (path.length <= max) return path;
  const parts = path.replace(/\\/g, "/").split("/");
  if (parts.length <= 2) return `${path.slice(0, max - 1)}…`;
  return `…/${parts.slice(-2).join("/")}`;
}

export function fileExtension(name: string): string {
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index + 1).toUpperCase() : "BOOK";
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
