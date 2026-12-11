<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  FileArchive,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  LoaderCircle,
  LockKeyhole,
  Smartphone,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-vue-next";
import type { BookFormat, Job, JobOptions, PublicConfig } from "@shared/types";
import { createJob, inspectPath, uploadFile } from "../lib/api";
import { pickBookPath, pickOutputDir, type AuthResult } from "../lib/trim";
import { loadOptions, saveOptions } from "../lib/storage";
import { useToast } from "../lib/toast";
import { formatBytes } from "../lib/format";

const props = defineProps<{
  config: PublicConfig;
  sdkAvailable: boolean;
  standalone: boolean;
  authResult: AuthResult | null;
}>();

const emit = defineEmits<{ created: [Job] }>();
const toast = useToast();

interface SelectedBook {
  source: "upload" | "fnos";
  uploadId?: string;
  path?: string;
  name: string;
  size: number;
  format: BookFormat;
  semanticPath?: string;
}

const options = reactive<JobOptions>(loadOptions());
const selected = ref<SelectedBook | null>(null);
const outputInfo = ref<{ path: string; semantic: string } | null>(null);
const password = ref("");
const busy = ref(false);
const uploading = ref(false);
const uploadPercent = ref(0);
const dragActive = ref(false);
const error = ref("");
const fileInput = ref<HTMLInputElement | null>(null);
let uploadController: AbortController | null = null;

const ACCEPT = ".pdf,.epub,.mobi,.azw,.azw3,.fb2,.cbz,.cbr,.txt";
const EXTENSIONS = new Set(["pdf", "epub", "mobi", "azw", "azw3", "fb2", "cbz", "cbr", "txt"]);

const widthOptions = computed(() =>
  props.config.widthPresets.map((width) => {
    const meta: Record<number, { title: string; desc: string }> = {
      1080: { title: "手机", desc: "省空间" },
      1240: { title: "标准", desc: "推荐" },
      1654: { title: "高清", desc: "更清晰" },
      2480: { title: "极清", desc: "大文件" },
    };
    return {
      width,
      title: meta[width]?.title || `${width}px`,
      desc: meta[width]?.desc || "自定义",
    };
  }),
);

const canStart = computed(() => {
  if (!selected.value || busy.value || uploading.value) return false;
  if (options.output === "custom" && !outputInfo.value) return false;
  if (!options.zip && !options.keepPages) return false;
  return true;
});

const maxUploadLabel = computed(() => formatBytes(props.config.limits.maxUploadBytes));

watch(
  options,
  (value) => {
    saveOptions(value);
  },
  { deep: true },
);

watch(
  () => options.output,
  (value) => {
    if (value === "library") {
      outputInfo.value = null;
      options.outputPath = undefined;
    }
  },
);

watch(
  () => props.authResult,
  (result) => {
    if (!result) return;
    if (result.status === "success" && result.paths[0]) {
      if (result.kind === "input") void applyFnosPath(result.paths[0]);
      else void applyOutputPath(result.paths[0]);
      return;
    }
    if (result.status === "error" || result.status === "cancel") {
      error.value = result.error === "access_denied" ? "你取消了飞牛文件授权" : "没有取得文件授权";
    }
  },
  { immediate: true },
);

function extensionOf(name: string): string {
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index + 1).toLowerCase() : "";
}

function validateFile(file: File): boolean {
  const ext = extensionOf(file.name);
  if (!EXTENSIONS.has(ext)) {
    error.value = `不支持 .${ext || "未知"} 文件，请选择 PDF、EPUB、MOBI、AZW、AZW3、FB2、CBZ、CBR 或 TXT。`;
    return false;
  }
  if (file.size > props.config.limits.maxUploadBytes) {
    error.value = `文件大小 ${formatBytes(file.size)}，超过上限 ${maxUploadLabel.value}。`;
    return false;
  }
  return true;
}

async function handleFile(file: File | undefined | null): Promise<void> {
  if (!file || uploading.value) return;
  error.value = "";
  if (!validateFile(file)) return;
  uploading.value = true;
  uploadPercent.value = 0;
  uploadController = new AbortController();
  try {
    const record = await uploadFile(
      file,
      (percent) => {
        uploadPercent.value = percent;
      },
      uploadController.signal,
    );
    selected.value = {
      source: "upload",
      uploadId: record.id,
      name: record.name,
      size: record.size,
      format: record.format,
    };
    toast.success("文件已上传");
  } catch (err) {
    const message = err instanceof Error ? err.message : "上传失败";
    error.value = message.includes("取消") ? "上传已取消" : message;
  } finally {
    uploading.value = false;
    uploadController = null;
  }
}

function cancelUpload(): void {
  uploadController?.abort();
}

function onFileChange(event: Event): void {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  target.value = "";
  void handleFile(file);
}

function onDrop(event: DragEvent): void {
  dragActive.value = false;
  const file = event.dataTransfer?.files?.[0];
  void handleFile(file);
}

async function pickFromFnos(): Promise<void> {
  error.value = "";
  if (!props.sdkAvailable) {
    error.value = "当前环境没有飞牛文件选择器，请直接上传文件。";
    return;
  }
  try {
    const result = await pickBookPath();
    if ("redirecting" in result) return;
    if (!result.paths[0]) {
      error.value = "没有选择文件";
      return;
    }
    await applyFnosPath(result.paths[0]);
  } catch (err) {
    error.value = err instanceof Error ? err.message : "飞牛文件选择失败";
  }
}

async function applyFnosPath(path: string): Promise<void> {
  busy.value = true;
  error.value = "";
  try {
    const info = await inspectPath(path, "input");
    if (!info.format) throw new Error("无法识别文件格式");
    selected.value = {
      source: "fnos",
      path,
      name: info.name || path.split("/").pop() || "书籍",
      size: info.size || 0,
      format: info.format as BookFormat,
      semanticPath: info.semanticPath,
    };
    toast.success("已选择飞牛文件");
  } catch (err) {
    error.value = err instanceof Error ? err.message : "无法读取这个文件";
  } finally {
    busy.value = false;
  }
}

async function chooseOutput(): Promise<void> {
  error.value = "";
  if (!props.sdkAvailable) {
    error.value = "当前环境没有飞牛文件夹选择器，请使用「应用库」输出。";
    return;
  }
  try {
    const result = await pickOutputDir();
    if ("redirecting" in result) return;
    if (!result.paths[0]) {
      error.value = "没有选择输出目录";
      return;
    }
    await applyOutputPath(result.paths[0]);
  } catch (err) {
    error.value = err instanceof Error ? err.message : "飞牛目录选择失败";
  }
}

async function applyOutputPath(path: string): Promise<void> {
  busy.value = true;
  error.value = "";
  try {
    const info = await inspectPath(path, "output");
    outputInfo.value = { path, semantic: info.semanticPath };
    options.output = "custom";
    options.outputPath = path;
    toast.success("输出目录已授权");
  } catch (err) {
    options.output = "library";
    outputInfo.value = null;
    options.outputPath = undefined;
    error.value = err instanceof Error ? err.message : "无法使用这个目录";
  } finally {
    busy.value = false;
  }
}

function clearSelection(): void {
  selected.value = null;
  password.value = "";
  error.value = "";
}

function openFilePicker(): void {
  if (uploading.value) return;
  fileInput.value?.click();
}

function onDropzoneKey(event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    openFilePicker();
  }
}

async function start(): Promise<void> {
  if (!canStart.value || !selected.value) return;
  error.value = "";
  if (options.output === "custom" && !outputInfo.value) {
    error.value = "请先选择输出目录";
    return;
  }
  busy.value = true;
  try {
    const job = await createJob({
      input: selected.value.source === "upload"
        ? { uploadId: selected.value.uploadId }
        : { path: selected.value.path },
      options: {
        ...options,
        outputPath: options.output === "custom" ? outputInfo.value?.path : undefined,
        password: password.value || undefined,
      },
    });
    emit("created", job);
    clearSelection();
  } catch (err) {
    error.value = err instanceof Error ? err.message : "创建任务失败";
  } finally {
    busy.value = false;
  }
}

function formatLabel(format: BookFormat): string {
  return props.config.formatLabels[format] || format.toUpperCase();
}
</script>

<template>
  <article class="panel new-panel">
    <header class="panel-head">
      <div>
        <p class="panel-kicker"><Sparkles :size="14" /> 新任务</p>
        <h2>选一本书，开始摊平</h2>
      </div>
      <span class="panel-badge">本地转换</span>
    </header>

    <div class="panel-body stack">
      <div class="source-grid">
        <div
          class="dropzone"
          :class="{ dragging: dragActive, filled: selected || uploading }"
          @click="openFilePicker"
          @dragenter.prevent="dragActive = true"
          @dragover.prevent="dragActive = true"
          @dragleave.prevent="dragActive = false"
          @drop.prevent="onDrop"
          role="button"
          tabindex="0"
          :aria-disabled="uploading"
          @keydown="onDropzoneKey"
        >
          <input
            ref="fileInput"
            class="visually-hidden"
            type="file"
            tabindex="-1"
            :accept="ACCEPT"
            @change="onFileChange"
          />

          <template v-if="uploading">
            <span class="drop-icon uploading"><LoaderCircle :size="26" class="spinning" /></span>
            <strong>正在上传 {{ uploadPercent }}%</strong>
            <p>文件只在本机传输，不会离开你的飞牛</p>
            <div class="progress progress-thin" role="progressbar" :aria-valuenow="uploadPercent" aria-valuemin="0" aria-valuemax="100" :aria-label="`上传进度 ${uploadPercent}%`"><span :style="{ width: `${uploadPercent}%` }"></span></div>
            <button class="btn btn-ghost small-btn upload-cancel" type="button" @click.stop="cancelUpload">取消上传</button>
          </template>

          <template v-else-if="selected">
            <span class="file-badge">{{ formatLabel(selected.format) }}</span>
            <div class="selected-file">
              <FileText :size="22" />
              <div class="selected-file-text">
                <strong :title="selected.name">{{ selected.name }}</strong>
                <span>
                  {{ formatBytes(selected.size) }}
                  <template v-if="selected.semanticPath"> · {{ selected.semanticPath }}</template>
                  <template v-else> · 临时上传</template>
                </span>
              </div>
              <button class="icon-btn small" type="button" title="移除" aria-label="移除已选文件" @click.stop="clearSelection">
                <X :size="16" />
              </button>
            </div>
            <p class="drop-hint">点击可重新选择</p>
          </template>

          <template v-else>
            <span class="drop-icon"><UploadCloud :size="28" /></span>
            <strong>拖入书籍，或点击上传</strong>
            <p>支持 PDF / EPUB / MOBI / AZW3 / FB2 / CBZ / CBR / TXT</p>
            <p class="drop-sub">单个文件最大 {{ maxUploadLabel }}</p>
          </template>
        </div>

        <button class="fnos-source" type="button" :disabled="!sdkAvailable || uploading" @click="pickFromFnos">
          <span class="fnos-icon"><FolderOpen :size="22" /></span>
          <span>
            <strong>从飞牛选择</strong>
            <small>{{ sdkAvailable ? "通过文件选择器授权路径" : "当前为浏览器模式" }}</small>
          </span>
        </button>
      </div>

      <p v-if="error" class="inline-error">
        <AlertCircle :size="15" />
        {{ error }}
      </p>

      <section class="option-section">
        <div class="option-head">
          <h3><ImageIcon :size="16" /> 输出图像</h3>
          <span class="option-note">宽度决定清晰度，高度按页面比例</span>
        </div>

        <div class="preset-grid" role="group" aria-label="输出宽度">
          <button
            v-for="preset in widthOptions"
            :key="preset.width"
            type="button"
            class="preset"
            :class="{ active: options.width === preset.width }"
            :aria-pressed="options.width === preset.width"
            @click="options.width = preset.width"
          >
            <span class="preset-title">{{ preset.title }}</span>
            <span class="preset-meta">{{ preset.width }}px · {{ preset.desc }}</span>
          </button>
        </div>

        <div class="inline-fields">
          <div class="field">
            <span class="field-label">图片格式</span>
            <div class="segmented compact">
              <button
                type="button"
                :class="{ active: options.imageFormat === 'jpeg' }"
                :aria-pressed="options.imageFormat === 'jpeg'"
                @click="options.imageFormat = 'jpeg'"
              >JPEG</button>
              <button
                type="button"
                :class="{ active: options.imageFormat === 'png' }"
                :aria-pressed="options.imageFormat === 'png'"
                @click="options.imageFormat = 'png'"
              >PNG</button>
            </div>
          </div>
          <label v-if="options.imageFormat === 'jpeg'" class="field slider-field">
            <span class="field-label">JPEG 质量 <b>{{ options.quality }}</b></span>
            <input v-model.number="options.quality" type="range" min="60" max="100" step="2" />
          </label>
          <label class="switch-field">
            <span>
              <span class="field-label">黑白图片</span>
              <small>适合文字书，体积更小</small>
            </span>
            <input v-model="options.grayscale" type="checkbox" class="switch-input" />
            <span class="switch-track" aria-hidden="true"></span>
          </label>
        </div>
      </section>

      <section class="option-section">
        <div class="option-head">
          <h3><HardDrive :size="16" /> 输出位置</h3>
          <span class="option-note">结果会同时出现在飞牛文件管理</span>
        </div>
        <div class="segmented output-tabs">
          <button
            type="button"
            :class="{ active: options.output === 'library' }"
            :aria-pressed="options.output === 'library'"
            @click="options.output = 'library'"
          >
            <HardDrive :size="15" /> 应用库
          </button>
          <button
            type="button"
            :class="{ active: options.output === 'custom' }"
            :aria-pressed="options.output === 'custom'"
            @click="options.output = 'custom'"
          >
            <FolderOpen :size="15" /> 选择目录
          </button>
        </div>

        <div v-if="options.output === 'library'" class="output-hint">
          <span class="output-icon"><FileArchive :size="18" /></span>
          <div>
            <strong>应用文件 / book2view / outputs</strong>
            <small>无需额外授权，直接在飞牛文件管理中查看</small>
          </div>
        </div>
        <div v-else class="output-hint custom">
          <span class="output-icon"><FolderOpen :size="18" /></span>
          <div class="output-custom-text">
            <strong>{{ outputInfo?.semantic || "尚未选择目录" }}</strong>
            <small v-if="outputInfo?.path" :title="outputInfo.path">{{ outputInfo.path }}</small>
            <small v-else>选择后会授权应用写入该目录</small>
          </div>
          <button class="btn btn-ghost small-btn" type="button" @click="chooseOutput">
            {{ outputInfo ? "更换" : "选择" }}
          </button>
        </div>
      </section>

      <details class="advanced">
        <summary>
          <span><ChevronDown :size="16" /> 更多选项</span>
          <small>页码范围、压缩包、密码</small>
        </summary>
        <div class="advanced-body">
          <label class="field">
            <span class="field-label">页码范围</span>
            <input
              v-model.trim="options.pageRange"
              type="text"
              inputmode="text"
              placeholder="留空为全部，例如 1-20,25,30-"
              maxlength="200"
            />
            <small class="field-help">从 1 开始，支持逗号、区间和开放式结尾</small>
          </label>

          <label v-if="selected?.format === 'pdf'" class="field">
            <span class="field-label"><LockKeyhole :size="14" /> PDF 打开密码</span>
            <input
              v-model="password"
              type="password"
              autocomplete="off"
              placeholder="仅加密 PDF 需要填写"
              maxlength="200"
            />
          </label>

          <div class="switch-list">
            <label class="switch-field">
              <span>
                <span class="field-label">生成 ZIP 压缩包</span>
                <small>与图片文件夹放在同一位置</small>
              </span>
              <input v-model="options.zip" type="checkbox" class="switch-input" />
              <span class="switch-track" aria-hidden="true"></span>
            </label>
            <label class="switch-field">
              <span>
                <span class="field-label">保留图片文件夹</span>
                <small>关闭后仅保留 ZIP，应用内无法预览</small>
              </span>
              <input v-model="options.keepPages" type="checkbox" class="switch-input" />
              <span class="switch-track" aria-hidden="true"></span>
            </label>
          </div>

          <p v-if="!options.zip && !options.keepPages" class="inline-error">
            <AlertCircle :size="15" />
            至少保留图片文件夹或生成 ZIP 中的一项。
          </p>
        </div>
      </details>

      <div class="start-dock">
        <button class="btn btn-primary btn-start" type="button" :disabled="!canStart" @click="start">
          <LoaderCircle v-if="busy" :size="18" class="spinning" />
          <Sparkles v-else :size="18" />
          {{ busy ? "正在创建任务…" : "开始转换" }}
        </button>
        <div class="start-hint">
          <Smartphone :size="15" />
          <span v-if="!selected">先选择一本书</span>
          <span v-else-if="options.output === 'custom' && !outputInfo">再选择一个输出目录</span>
          <span v-else>转换在本机完成，可随时离开页面</span>
        </div>
      </div>
    </div>
  </article>
</template>
