<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LoaderCircle,
  X,
} from "lucide-vue-next";
import type { Job } from "@shared/types";
import { pageUrl } from "../lib/api";
import { useDialog } from "../lib/dialog";

const props = defineProps<{ job: Job; page: number }>();
const emit = defineEmits<{ close: []; "update:page": [page: number] }>();

const loading = ref(true);
const failed = ref(false);
const touchStartX = ref<number | null>(null);
const touchStartY = ref<number | null>(null);
const viewer = ref<HTMLElement | null>(null);
const closeButton = ref<HTMLElement | null>(null);
useDialog(viewer, () => emit("close"), { initialFocus: closeButton });

const total = computed(() => props.job.output?.pageCount || 0);
const canPrev = computed(() => props.page > 1);
const canNext = computed(() => props.page < total.value);
const src = computed(() => pageUrl(props.job.id, props.page));

function go(page: number): void {
  if (page < 1 || page > total.value || page === props.page) return;
  loading.value = true;
  failed.value = false;
  emit("update:page", page);
}

function onKey(event: KeyboardEvent): void {
  if (event.key === "ArrowLeft") go(props.page - 1);
  else if (event.key === "ArrowRight") go(props.page + 1);
}

function onTouchStart(event: TouchEvent): void {
  const touch = event.touches[0];
  if (!touch) return;
  touchStartX.value = touch.clientX;
  touchStartY.value = touch.clientY;
}

function onTouchEnd(event: TouchEvent): void {
  const touch = event.changedTouches[0];
  if (!touch || touchStartX.value == null || touchStartY.value == null) return;
  const dx = touch.clientX - touchStartX.value;
  const dy = touch.clientY - touchStartY.value;
  touchStartX.value = null;
  touchStartY.value = null;
  if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
  if (dx > 0) go(props.page - 1);
  else go(props.page + 1);
}

watch(
  () => props.page,
  (page) => {
    for (const neighbor of [page - 1, page + 1]) {
      if (neighbor >= 1 && neighbor <= total.value) {
        const image = new Image();
        image.src = pageUrl(props.job.id, neighbor);
      }
    }
  },
  { immediate: true },
);

onMounted(() => {
  window.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
});
</script>

<template>
  <Teleport to="body">
    <div ref="viewer" class="viewer" role="dialog" aria-modal="true" tabindex="-1" :aria-label="`页面预览，第 ${page} 页`">
      <header class="viewer-head">
        <button ref="closeButton" class="icon-btn viewer-btn" type="button" title="关闭" aria-label="关闭预览" @click="emit('close')">
          <X :size="20" />
        </button>
        <div class="viewer-title">
          <strong :title="job.input.name">{{ job.input.name }}</strong>
          <span>{{ page }} / {{ total }}</span>
        </div>
        <a
          class="icon-btn viewer-btn"
          :href="src"
          target="_blank"
          rel="noopener"
          title="在新标签打开原图"
        >
          <ExternalLink :size="18" />
        </a>
      </header>

      <div
        class="viewer-stage"
        @touchstart.passive="onTouchStart"
        @touchend.passive="onTouchEnd"
        @click.self="emit('close')"
      >
        <button
          class="viewer-nav prev"
          type="button"
          :disabled="!canPrev"
          title="上一页"
          @click="go(page - 1)"
        >
          <ChevronLeft :size="28" />
        </button>

        <div class="viewer-image-wrap">
          <div v-if="loading && !failed" class="viewer-loading">
            <LoaderCircle :size="28" class="spinning" />
            <span>正在加载第 {{ page }} 页</span>
          </div>
          <div v-if="failed" class="viewer-loading error">
            <span>这一页无法显示，可能已被移动或删除。</span>
          </div>
          <img
            :key="src"
            :src="src"
            :alt="`第 ${page} 页`"
            class="viewer-image"
            :class="{ ready: !loading && !failed }"
            decoding="async"
            @load="loading = false"
            @error="
              loading = false;
              failed = true;
            "
          />
        </div>

        <button
          class="viewer-nav next"
          type="button"
          :disabled="!canNext"
          title="下一页"
          @click="go(page + 1)"
        >
          <ChevronRight :size="28" />
        </button>
      </div>

      <footer class="viewer-foot">
        <span class="viewer-hint">左右滑动或使用方向键翻页</span>
        <div class="viewer-pager">
          <button class="btn btn-ghost small-btn" type="button" :disabled="!canPrev" @click="go(page - 1)">
            上一页
          </button>
          <span>{{ page }} / {{ total }}</span>
          <button class="btn btn-ghost small-btn" type="button" :disabled="!canNext" @click="go(page + 1)">
            下一页
          </button>
        </div>
      </footer>
    </div>
  </Teleport>
</template>
