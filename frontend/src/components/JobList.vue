<script setup lang="ts">
import { computed, ref } from "vue";
import { Inbox, LoaderCircle, RefreshCw } from "lucide-vue-next";
import type { Job } from "@shared/types";
import JobCard from "./JobCard.vue";

const props = defineProps<{
  jobs: Job[];
  loading: boolean;
  selectedId: string | null;
}>();

const emit = defineEmits<{
  open: [job: Job];
  refresh: [];
  download: [job: Job];
  cancel: [job: Job];
}>();

type Filter = "all" | "active" | "done" | "error";
const filter = ref<Filter>("all");

const filters: { key: Filter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "active", label: "进行中" },
  { key: "done", label: "已完成" },
  { key: "error", label: "失败" },
];

const counts = computed(() => ({
  all: props.jobs.length,
  active: props.jobs.filter((job) => job.status === "running" || job.status === "queued").length,
  done: props.jobs.filter((job) => job.status === "done").length,
  error: props.jobs.filter((job) => job.status === "error" || job.status === "canceled").length,
}));

const filtered = computed(() => {
  if (filter.value === "active") {
    return props.jobs.filter((job) => job.status === "running" || job.status === "queued");
  }
  if (filter.value === "done") return props.jobs.filter((job) => job.status === "done");
  if (filter.value === "error") {
    return props.jobs.filter((job) => job.status === "error" || job.status === "canceled");
  }
  return props.jobs;
});
</script>

<template>
  <article class="panel jobs-panel">
    <header class="panel-head jobs-head">
      <div>
        <p class="panel-kicker"><LoaderCircle :size="14" /> 任务队列</p>
        <h2>最近的任务</h2>
      </div>
      <button class="icon-btn" type="button" title="刷新" aria-label="刷新任务列表" :disabled="loading" @click="emit('refresh')">
        <RefreshCw :size="17" :class="{ spinning: loading }" />
      </button>
    </header>

    <div class="filter-row">
      <button
        v-for="item in filters"
        :key="item.key"
        type="button"
        class="filter-chip"
        :class="{ active: filter === item.key }"
        :aria-pressed="filter === item.key"
        @click="filter = item.key"
      >
        {{ item.label }}
        <span v-if="counts[item.key]">{{ counts[item.key] }}</span>
      </button>
    </div>

    <div v-if="filtered.length" class="job-list">
      <JobCard
        v-for="job in filtered"
        :key="job.id"
        :job="job"
        :active="job.id === selectedId"
        @open="emit('open', job)"
        @download="emit('download', job)"
        @cancel="emit('cancel', job)"
      />
    </div>

    <div v-else class="empty-state">
      <span class="empty-icon"><Inbox :size="28" /></span>
      <h3>{{ filter === "all" ? "还没有任务" : "这个分类里没有任务" }}</h3>
      <p v-if="filter === 'all'">选择一本书开始转换，任务会实时出现在这里。</p>
      <p v-else>切换上方分类，或新建一个转换任务。</p>
    </div>
  </article>
</template>
