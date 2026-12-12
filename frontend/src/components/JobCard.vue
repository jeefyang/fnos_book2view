<script setup lang="ts">
import { computed, ref } from "vue";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock3,
  Download,
  FileArchive,
  FolderOpen,
  Images,
  X,
} from "lucide-vue-next";
import type { Job } from "@shared/types";
import { pageUrl } from "../lib/api";
import {
  formatBytes,
  formatDate,
  shortSemanticPath,
  STATUS_LABELS,
  STAGE_LABELS,
  statusTone,
} from "../lib/format";

const props = defineProps<{ job: Job; active: boolean }>();
const emit = defineEmits<{
  open: [];
  download: [];
  cancel: [];
}>();

const thumbFailed = ref(false);
const isActive = computed(() => props.job.status === "running" || props.job.status === "queued");
const isDone = computed(() => props.job.status === "done");
const percent = computed(() => Math.max(0, Math.min(100, props.job.progress.percent)));
const showThumb = computed(
  () =>
    isDone.value &&
    props.job.options.keepPages !== false &&
    props.job.output &&
    props.job.output.pageCount > 0 &&
    !thumbFailed.value,
);

function onCardKey(event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    emit("open");
  }
}

const meta = computed(() => {
  if (isDone.value && props.job.output) {
    const parts = [`${props.job.output.pageCount} 页`];
    if (props.job.options.keepPages) parts.push(formatBytes(props.job.output.bytes));
    if (props.job.output.zipBytes) parts.push(`ZIP ${formatBytes(props.job.output.zipBytes)}`);
    return parts.join(" · ");
  }
  return `${props.job.input.format.toUpperCase()} · ${formatBytes(props.job.input.size)}`;
});

const outputPathLabel = computed(() => {
  const output = props.job.output;
  if (!output) return "";
  if (!props.job.options.keepPages && output.zip) return output.semanticZip || output.zip;
  return output.semanticDir || output.dir;
});
</script>

<template>
  <article
    class="job-card"
    :class="{ active, running: isActive, done: isDone, failed: job.status === 'error' }"
    tabindex="0"
    role="button"
    @click="emit('open')"
    @keydown="onCardKey"
  >
    <div class="job-thumb" :class="{ placeholder: !showThumb }">
      <img
        v-if="showThumb"
        :src="pageUrl(job.id, 1)"
        alt=""
        loading="lazy"
        @error="thumbFailed = true"
      />
      <BookOpen v-else :size="26" />
      <span v-if="isActive" class="thumb-live"></span>
    </div>

    <div class="job-body">
      <div class="job-topline">
        <strong class="job-name" :title="job.input.name">{{ job.input.name }}</strong>
        <span class="status-chip" :class="statusTone(job.status)">
          <CheckCircle2 v-if="job.status === 'done'" :size="13" />
          <AlertCircle v-else-if="job.status === 'error'" :size="13" />
          <Clock3 v-else-if="job.status === 'queued'" :size="13" />
          <span v-else-if="job.status === 'running'" class="pulse-dot"></span>
          {{ STATUS_LABELS[job.status] || job.status }}
        </span>
      </div>

      <p class="job-meta">{{ meta }}</p>

      <div v-if="isActive" class="job-progress">
        <div class="progress" role="progressbar" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100" :aria-label="`转换进度 ${percent}%`"><span :style="{ width: `${percent}%` }"></span></div>
        <div class="job-progress-line">
          <span>{{ job.progress.message || STAGE_LABELS[job.stage] || "处理中" }}</span>
          <b>{{ percent }}%</b>
        </div>
      </div>

      <p v-else-if="job.status === 'error'" class="job-error" :title="job.error?.message">
        <AlertCircle :size="14" />
        {{ job.error?.message || "转换失败" }}
      </p>

      <p v-else-if="job.status === 'canceled'" class="job-error neutral">
        <X :size="14" />
        任务已取消
      </p>

      <div v-else-if="isDone && job.output" class="job-output">
        <span><Images :size="13" /> {{ job.output.width }}×{{ job.output.height }}</span>
        <span v-if="job.output.zip"><FileArchive :size="13" /> ZIP</span>
        <span v-if="outputPathLabel" class="job-path" :title="outputPathLabel">
          <FileArchive v-if="!job.options.keepPages" :size="13" />
          <FolderOpen v-else :size="13" />
          {{ shortSemanticPath(outputPathLabel) }}
        </span>
      </div>

      <div class="job-footer">
        <span class="job-time">{{ formatDate(job.createdAt) }}</span>
        <div class="job-actions">
          <button
            v-if="isDone && job.output?.zip"
            class="icon-btn small"
            type="button"
            title="下载 ZIP"
            aria-label="下载 ZIP"
            @click.stop="emit('download')"
          >
            <Download :size="15" />
          </button>
          <button
            v-if="isActive"
            class="text-btn danger-text"
            type="button"
            aria-label="取消任务"
            @click.stop="emit('cancel')"
          >
            取消
          </button>
          <span v-else class="text-btn">查看详情</span>
        </div>
      </div>
    </div>
  </article>
</template>
