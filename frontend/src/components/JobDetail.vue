<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  Eye,
  FileArchive,
  FolderOpen,
  Images,
  LoaderCircle,
  Trash2,
  X,
} from "lucide-vue-next";
import type { Job, PublicConfig } from "@shared/types";
import { pageUrl } from "../lib/api";
import {
  formatBytes,
  formatDate,
  STATUS_LABELS,
  STAGE_LABELS,
  statusTone,
} from "../lib/format";
import { useToast } from "../lib/toast";
import { useDialog } from "../lib/dialog";

const props = defineProps<{ job: Job; config: PublicConfig | null }>();
const emit = defineEmits<{
  close: [];
  cancel: [];
  delete: [];
  download: [];
  openFolder: [];
  openPage: [page: number];
}>();

const toast = useToast();
const pageLimit = ref(12);
const copied = ref(false);
const drawer = ref<HTMLElement | null>(null);
const closeButton = ref<HTMLElement | null>(null);
useDialog(drawer, () => emit("close"), { initialFocus: closeButton });

watch(
  () => props.job.id,
  () => {
    pageLimit.value = 12;
    copied.value = false;
  },
);

const isActive = computed(() => props.job.status === "running" || props.job.status === "queued");
const isDone = computed(() => props.job.status === "done");
const canDelete = computed(
  () => props.job.status === "done" || props.job.status === "error" || props.job.status === "canceled",
);
const percent = computed(() => Math.max(0, Math.min(100, props.job.progress.percent)));
const pages = computed(() => {
  const total = props.job.output?.pageCount || 0;
  return Array.from({ length: Math.min(total, pageLimit.value) }, (_, index) => index + 1);
});

const formatLabel = computed(
  () => props.config?.formatLabels[props.job.input.format] || props.job.input.format.toUpperCase(),
);

const outputLabel = computed(() => {
  if (!props.job.output) return "";
  if (!props.job.options.keepPages && props.job.output.zip) {
    return props.job.output.semanticZip || props.job.output.zip;
  }
  return props.job.output.semanticDir || props.job.output.dir;
});

const copyTarget = computed(() => {
  if (!props.job.output) return "";
  if (!props.job.options.keepPages && props.job.output.zip) return props.job.output.zip;
  return props.job.output.dir;
});

async function copyPath(): Promise<void> {
  if (!copyTarget.value) return;
  try {
    await navigator.clipboard.writeText(copyTarget.value);
    copied.value = true;
    toast.success("路径已复制");
    window.setTimeout(() => (copied.value = false), 1800);
  } catch {
    toast.error("无法复制路径");
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="drawer-overlay" @click.self="emit('close')">
      <aside ref="drawer" class="drawer" role="dialog" aria-modal="true" tabindex="-1" aria-label="任务详情">
        <header class="drawer-head">
          <button ref="closeButton" class="icon-btn" type="button" title="关闭" aria-label="关闭任务详情" @click="emit('close')">
            <ArrowLeft :size="18" />
          </button>
          <div class="drawer-title">
            <span class="panel-kicker">任务详情</span>
            <h2 :title="job.input.name">{{ job.input.name }}</h2>
          </div>
          <span class="status-chip" :class="statusTone(job.status)">
            {{ STATUS_LABELS[job.status] || job.status }}
          </span>
        </header>

        <div class="drawer-body">
          <section class="detail-status" :class="statusTone(job.status)">
            <div class="detail-status-top">
              <div>
                <span class="detail-stage">{{ STAGE_LABELS[job.stage] || job.stage }}</span>
                <p v-if="isActive">{{ job.progress.message || "正在处理…" }}</p>
                <p v-else-if="job.status === 'done'">全部页面已生成，可以直接预览或下载。</p>
                <p v-else-if="job.status === 'error'">{{ job.error?.message || "转换失败" }}</p>
                <p v-else-if="job.status === 'canceled'">任务已取消，输出文件已清理。</p>
                <p v-else>任务正在排队，稍后自动开始。</p>
              </div>
              <div v-if="isActive" class="detail-percent">{{ percent }}<small>%</small></div>
              <div v-else-if="isDone && job.output" class="detail-percent">
                {{ job.output.pageCount }}<small>页</small>
              </div>
            </div>
            <div v-if="isActive" class="progress detail-progress" role="progressbar" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100" :aria-label="`转换进度 ${percent}%`">
              <span :style="{ width: `${percent}%` }"></span>
            </div>
          </section>

          <section class="meta-grid">
            <div class="meta-item">
              <span>输入</span>
              <strong>{{ formatLabel }} · {{ formatBytes(job.input.size) }}</strong>
            </div>
            <div class="meta-item">
              <span>创建时间</span>
              <strong>{{ formatDate(job.createdAt) }}</strong>
            </div>
            <div class="meta-item">
              <span>输出宽度</span>
              <strong>
                {{ job.options.width === 0 ? "原始尺寸" : `${job.options.width}px` }} ·
                {{ job.options.imageFormat.toUpperCase() }}
              </strong>
            </div>
            <div class="meta-item">
              <span>页码范围</span>
              <strong>{{ job.options.pageRange || "全部页面" }}</strong>
            </div>
          </section>

          <section v-if="job.output" class="detail-section">
            <div class="detail-section-head">
              <h3><FolderOpen :size="16" /> 输出结果</h3>
              <button v-if="isDone" class="text-btn" type="button" @click="emit('openFolder')">
                在文件管理中打开
              </button>
            </div>
            <button class="path-box" type="button" :title="outputLabel" @click="copyPath">
              <FolderOpen v-if="job.options.keepPages" :size="16" />
              <FileArchive v-else :size="16" />
              <span>{{ outputLabel }}</span>
              <Check v-if="copied" :size="15" class="path-check" />
              <Copy v-else :size="15" />
            </button>
            <div class="output-stats">
              <span><Images :size="14" /> {{ job.output.pageCount }} 页</span>
              <span>{{ job.output.width }}×{{ job.output.height }}</span>
              <span v-if="job.options.keepPages">{{ formatBytes(job.output.bytes) }}</span>
              <span v-if="job.output.zipBytes">
                <FileArchive :size="14" /> ZIP {{ formatBytes(job.output.zipBytes) }}
              </span>
            </div>
            <div v-if="isDone" class="detail-actions">
              <button
                v-if="job.output.zip"
                class="btn btn-primary"
                type="button"
                @click="emit('download')"
              >
                <Download :size="16" />
                下载 ZIP
              </button>
              <button class="btn btn-ghost" type="button" @click="emit('openFolder')">
                <FolderOpen :size="16" />
                打开文件夹
              </button>
            </div>
          </section>

          <section v-if="isDone && job.output && job.options.keepPages" class="detail-section">
            <div class="detail-section-head">
              <h3><Eye :size="16" /> 页面预览</h3>
              <span class="muted small">
                共 {{ job.output.pageCount }} 页
              </span>
            </div>
            <div class="page-grid">
              <button
                v-for="page in pages"
                :key="page"
                class="page-thumb"
                type="button"
                :title="`第 ${page} 页`"
                @click="emit('openPage', page)"
              >
                <img
                  :src="pageUrl(job.id, page)"
                  :alt="`第 ${page} 页`"
                  loading="lazy"
                  decoding="async"
                />
                <span>{{ page }}</span>
              </button>
            </div>
            <button
              v-if="job.output.pageCount > pages.length"
              class="btn btn-ghost load-more"
              type="button"
              @click="pageLimit += 24"
            >
              <LoaderCircle :size="15" />
              加载更多（{{ pages.length }} / {{ job.output.pageCount }}）
            </button>
          </section>

          <section v-if="job.error" class="detail-section error-box">
            <AlertCircle :size="18" />
            <div>
              <strong>{{ job.error.code }}</strong>
              <p>{{ job.error.message }}</p>
            </div>
          </section>

          <section class="detail-section danger-zone">
            <button v-if="isActive" class="btn btn-ghost danger-text" type="button" @click="emit('cancel')">
              <X :size="15" />
              取消任务
            </button>
            <button v-if="canDelete" class="btn btn-ghost danger-text" type="button" @click="emit('delete')">
              <Trash2 :size="15" />
              删除任务与输出
            </button>
          </section>
        </div>
      </aside>
    </div>
  </Teleport>
</template>
