<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  AlertTriangle,
  BookOpen,
  Download,
  FolderOpen,
  LoaderCircle,
  Monitor,
  Moon,
  RefreshCw,
  Sun,
  UserRound,
  Wifi,
  WifiOff,
} from "lucide-vue-next";
import type { Job, PublicConfig } from "@shared/types";
import {
  apiUrl,
  cancelJob,
  deleteJob,
  downloadUrl,
  getConfig,
  getJobs,
} from "./lib/api";
import { initTrim, openFolder, trimState, type AuthResult } from "./lib/trim";
import { consumeAuthResult } from "./lib/trim";
import { loadTab, loadTheme, saveTab } from "./lib/storage";
import { applyHostTheme, getThemeMode, setTheme } from "./lib/theme";
import { useToast } from "./lib/toast";
import { formatBytes, STATUS_LABELS, statusTone } from "./lib/format";
import NewJobPanel from "./components/NewJobPanel.vue";
import JobList from "./components/JobList.vue";
import JobDetail from "./components/JobDetail.vue";
import PageViewer from "./components/PageViewer.vue";
import ToastHost from "./components/ToastHost.vue";
import ConfirmDialog from "./components/ConfirmDialog.vue";

const toast = useToast();
const trim = trimState();
const { available: sdkAvailable, standalone, hostTheme } = trim;

const config = ref<PublicConfig | null>(null);
const jobs = ref<Job[]>([]);
const loading = ref(true);
const fatal = ref("");
const tab = ref<"new" | "jobs">(loadTab());
const selectedId = ref<string | null>(null);
const viewer = ref<{ jobId: string; page: number } | null>(null);
const authResult = ref<AuthResult | null>(consumeAuthResult());
const confirmDelete = ref<Job | null>(null);
const themeMode = ref(getThemeMode());
const online = ref(true);
const refreshing = ref(false);
const isWide = ref(window.matchMedia("(min-width: 1040px)").matches);

const selectedJob = computed(() => jobs.value.find((job) => job.id === selectedId.value) || null);
const viewerJob = computed(() =>
  viewer.value ? jobs.value.find((job) => job.id === viewer.value?.jobId) || null : null,
);
const activeCount = computed(
  () => jobs.value.filter((job) => job.status === "running" || job.status === "queued").length,
);

let eventSource: EventSource | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let mediaTimer: ReturnType<typeof setTimeout> | null = null;
const media = window.matchMedia("(min-width: 1040px)");

function onMediaChange(event: MediaQueryListEvent): void {
  if (mediaTimer) clearTimeout(mediaTimer);
  mediaTimer = setTimeout(() => {
    isWide.value = event.matches;
  }, 80);
}

function upsertJob(job: Job): void {
  const index = jobs.value.findIndex((item) => item.id === job.id);
  if (index >= 0) jobs.value.splice(index, 1, job);
  else jobs.value.unshift(job);
}

function removeJob(id: string): void {
  jobs.value = jobs.value.filter((job) => job.id !== id);
  if (selectedId.value === id) selectedId.value = null;
  if (viewer.value?.jobId === id) viewer.value = null;
}

async function refreshJobs(showToast = false): Promise<void> {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    const list = await getJobs();
    const incoming = new Map(list.map((job) => [job.id, job]));
    const merged = list.map((job) => {
      const current = jobs.value.find((item) => item.id === job.id);
      return current && current.updatedAt > job.updatedAt ? current : job;
    });
    // Keep a just-created job that a slightly older snapshot has not seen yet.
    for (const job of jobs.value) {
      if (!incoming.has(job.id) && job.status === "queued") merged.unshift(job);
    }
    jobs.value = merged;
    online.value = true;
    if (showToast) toast.success("任务列表已刷新");
  } catch (err) {
    online.value = false;
    if (showToast) toast.error(err instanceof Error ? err.message : "刷新失败");
  } finally {
    refreshing.value = false;
  }
}

function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startPolling(): void {
  if (pollTimer) return;
  pollTimer = setInterval(() => void refreshJobs(), 3000);
}

function connectEvents(): void {
  if (eventSource) eventSource.close();
  try {
    eventSource = new EventSource(apiUrl("api/events"));
  } catch {
    startPolling();
    return;
  }
  eventSource.onopen = () => {
    online.value = true;
    stopPolling();
    void refreshJobs();
  };
  eventSource.addEventListener("job", (event) => {
    try {
      const job = JSON.parse((event as MessageEvent).data) as Job;
      if (job && typeof job.id === "string") upsertJob(job);
    } catch {
      // ignore malformed events
    }
  });
  eventSource.addEventListener("removed", (event) => {
    try {
      const payload = JSON.parse((event as MessageEvent).data) as { id?: string };
      if (payload?.id) removeJob(payload.id);
    } catch {
      // ignore
    }
  });
  eventSource.onerror = () => {
    online.value = false;
    eventSource?.close();
    eventSource = null;
    startPolling();
    if (!reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectEvents();
      }, 5000);
    }
  };
}

async function load(): Promise<void> {
  loading.value = true;
  fatal.value = "";
  try {
    const [cfg, list] = await Promise.all([getConfig(), getJobs()]);
    config.value = cfg;
    jobs.value = list;
    online.value = true;
    connectEvents();
  } catch (err) {
    fatal.value = err instanceof Error ? err.message : "无法连接应用服务";
  } finally {
    loading.value = false;
  }
}

async function initialize(): Promise<void> {
  themeMode.value = loadTheme();
  void initTrim();
  applyHostTheme(hostTheme.value);
  await load();
}

function cycleTheme(): void {
  const order = ["auto", "light", "dark"] as const;
  const next = order[(order.indexOf(themeMode.value) + 1) % order.length]!;
  setTheme(next);
  themeMode.value = next;
}

function themeLabel(): string {
  if (themeMode.value === "auto") return "跟随系统";
  return themeMode.value === "dark" ? "深色" : "浅色";
}

function onCreated(job: Job): void {
  upsertJob(job);
  if (!isWide.value) {
    tab.value = "jobs";
    saveTab("jobs");
  }
  toast.success("任务已加入队列");
  window.setTimeout(() => {
    selectedId.value = job.id;
  }, 60);
}

function onCreatedBatch(created: Job[]): void {
  for (const job of created) upsertJob(job);
  if (!isWide.value) {
    tab.value = "jobs";
    saveTab("jobs");
  }
  if (created[0]) {
    window.setTimeout(() => {
      selectedId.value = created[0]!.id;
    }, 60);
  }
}

async function onCancel(job: Job): Promise<void> {
  try {
    const updated = await cancelJob(job.id);
    upsertJob(updated);
    toast.push("已请求取消任务");
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "取消失败");
  }
}

function onAskDelete(job: Job): void {
  confirmDelete.value = job;
}

async function onConfirmDelete(): Promise<void> {
  const job = confirmDelete.value;
  if (!job) return;
  confirmDelete.value = null;
  try {
    await deleteJob(job.id);
    removeJob(job.id);
    toast.success("任务与输出文件已删除");
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "删除失败");
  }
}

function onDownload(job: Job): void {
  if (job.status !== "done" || !job.output?.zip) {
    toast.error("这个任务没有可下载的压缩包");
    return;
  }
  const anchor = document.createElement("a");
  anchor.href = downloadUrl(job.id);
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

async function onOpenFolder(job: Job): Promise<void> {
  if (!job.output?.dir) return;
  if (await openFolder(job.output.dir)) return;
  try {
    await navigator.clipboard.writeText(job.output.dir);
    toast.push("当前环境无法打开文件管理器，路径已复制");
  } catch {
    toast.error("当前环境无法打开文件管理器");
  }
}

function openViewer(job: Job, page: number): void {
  viewer.value = { jobId: job.id, page };
}

function setViewerPage(page: number): void {
  if (viewer.value) viewer.value = { ...viewer.value, page };
}

function switchTab(next: "new" | "jobs"): void {
  tab.value = next;
  saveTab(next);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

watch(selectedId, (id) => {
  if (id && !jobs.value.some((job) => job.id === id)) selectedId.value = null;
});

watch(hostTheme, (host) => applyHostTheme(host));

onMounted(() => {
  media.addEventListener("change", onMediaChange);
  void initialize();
});

onBeforeUnmount(() => {
  media.removeEventListener("change", onMediaChange);
  eventSource?.close();
  stopPolling();
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (mediaTimer) clearTimeout(mediaTimer);
});
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <img class="brand-mark" src="/images/icon_64.png" alt="" />
          <div class="brand-text">
            <strong>书页工坊</strong>
            <span>Book2View</span>
          </div>
        </div>
        <div class="top-actions">
          <span class="net-chip" :class="{ offline: !online }" :title="online ? '实时连接正常' : '实时连接断开，正在轮询'">
            <Wifi v-if="online" :size="14" />
            <WifiOff v-else :size="14" />
            <span class="net-text">{{ online ? "实时同步" : "轮询中" }}</span>
          </span>
          <button class="icon-btn" type="button" :aria-label="`主题：${themeLabel()}`" :title="`主题：${themeLabel()}`" @click="cycleTheme">
            <Monitor v-if="themeMode === 'auto'" :size="18" />
            <Sun v-else-if="themeMode === 'light'" :size="18" />
            <Moon v-else :size="18" />
          </button>
          <span v-if="config" class="user-chip" :title="`飞牛用户 ${config.user.username}`">
            <UserRound :size="14" />
            <span>{{ config.user.username }}</span>
          </span>
        </div>
      </div>
    </header>

    <main class="page">
      <section class="hero">
        <div class="hero-copy">
          <p class="eyebrow">
            <BookOpen :size="15" />
            飞牛 NAS · 本地转换
          </p>
          <h1>把书，摊成<br /><em>一张张图。</em></h1>
          <p class="hero-desc">
            PDF、EPUB、MOBI、AZW3、FB2、CBZ、CBR、TXT 都能转成逐页图片，
            输出图片文件夹或 ZIP，手机、平板、电脑都能用。
          </p>
          <div class="format-chips" aria-label="支持的格式">
            <span>PDF</span><span>EPUB</span><span>MOBI</span><span>AZW3</span>
            <span>FB2</span><span>CBZ</span><span>CBR</span><span>TXT</span>
          </div>
        </div>
        <div class="hero-mark" aria-hidden="true">
          <img src="/images/icon_256.png" alt="" />
          <div class="hero-mark-glow"></div>
        </div>
      </section>

      <nav class="tabs" role="tablist" aria-label="页面切换">
        <button
          type="button"
          class="tab"
          role="tab"
          :aria-selected="tab === 'new'"
          :class="{ active: tab === 'new' }"
          @click="switchTab('new')"
        >
          <BookOpen :size="16" />
          新建转换
        </button>
        <button
          type="button"
          class="tab"
          role="tab"
          :aria-selected="tab === 'jobs'"
          :class="{ active: tab === 'jobs' }"
          @click="switchTab('jobs')"
        >
          <LoaderCircle :size="16" :class="{ spinning: activeCount > 0 }" />
          任务
          <span v-if="jobs.length" class="tab-count">{{ jobs.length }}</span>
        </button>
      </nav>

      <div v-if="loading" class="columns">
        <div class="panel skeleton-panel">
          <div class="skeleton skeleton-title"></div>
          <div class="skeleton skeleton-block"></div>
          <div class="skeleton skeleton-line"></div>
          <div class="skeleton skeleton-line short"></div>
        </div>
        <div class="panel skeleton-panel">
          <div class="skeleton skeleton-title"></div>
          <div class="skeleton skeleton-row"></div>
          <div class="skeleton skeleton-row"></div>
          <div class="skeleton skeleton-row"></div>
        </div>
      </div>

      <div v-else-if="fatal" class="fatal panel">
        <AlertTriangle :size="34" />
        <h2>暂时打不开书页工坊</h2>
        <p>{{ fatal }}</p>
        <p class="muted">
          如果你是从浏览器直接访问，请在飞牛桌面或飞牛 App 中打开本应用；
          本地开发时请确认后端已在 8787 端口启动。
        </p>
        <button class="btn btn-primary" type="button" @click="load">
          <RefreshCw :size="16" />
          重试
        </button>
      </div>

      <div v-else-if="config" class="columns">
        <section class="col col-new" :class="{ 'mobile-hidden': !isWide && tab !== 'new' }">
          <NewJobPanel
            :config="config"
            :sdk-available="sdkAvailable"
            :standalone="standalone"
            :auth-result="authResult"
            @created="onCreated"
            @created-batch="onCreatedBatch"
          />
        </section>

        <section class="col col-jobs" :class="{ 'mobile-hidden': !isWide && tab !== 'jobs' }">
          <JobList
            :jobs="jobs"
            :loading="refreshing"
            :selected-id="selectedId"
            @open="selectedId = $event.id"
            @refresh="refreshJobs(true)"
            @download="onDownload"
            @cancel="onCancel"
          />
        </section>
      </div>

      <section v-if="config" class="info-grid">
        <article class="info-card">
          <Download :size="20" />
          <h3>文件夹或压缩包</h3>
          <p>每页按顺序命名，图片文件夹与 ZIP 二选一，适合相册、阅读器或归档。</p>
        </article>
        <article class="info-card">
          <FolderOpen :size="20" />
          <h3>结果留在飞牛</h3>
          <p>默认写入原书所在目录，也可选择应用库或授权到你的存储空间目录。</p>
        </article>
        <article class="info-card">
          <BookOpen :size="20" />
          <h3>格式覆盖广</h3>
          <p>内置 MuPDF 与 AZW3/CBR 解析，无需在 NAS 上额外安装 Calibre 或桌面软件。</p>
        </article>
      </section>
    </main>

    <footer class="footer">
      <span>书页工坊 v{{ config?.version || "1.1.0" }}</span>
      <span class="dot">·</span>
      <span>转换在本机完成，文件不会离开你的飞牛</span>
      <span class="dot">·</span>
      <span>{{ sdkAvailable ? (standalone ? "浏览器模式 · 可上传" : "飞牛文件授权已就绪") : standalone ? "浏览器模式 · 仅上传" : "等待飞牛环境" }}</span>
    </footer>

    <JobDetail
      v-if="selectedJob"
      :job="selectedJob"
      :config="config"
      @close="selectedId = null"
      @cancel="onCancel(selectedJob)"
      @delete="onAskDelete(selectedJob)"
      @download="onDownload(selectedJob)"
      @open-folder="onOpenFolder(selectedJob)"
      @open-page="(page) => openViewer(selectedJob!, page)"
    />

    <PageViewer
      v-if="viewer && viewerJob"
      :job="viewerJob"
      :page="viewer.page"
      @close="viewer = null"
      @update:page="setViewerPage"
    />

    <ConfirmDialog
      v-if="confirmDelete"
      title="删除这个任务？"
      :message="`任务记录和它生成的图片、压缩包都会被删除，无法恢复。${confirmDelete.input.name}`"
      confirm-text="删除任务"
      danger
      @cancel="confirmDelete = null"
      @confirm="onConfirmDelete"
    />

    <ToastHost />
  </div>
</template>
