/** Types shared by the fnOS backend and the Vue frontend. */

export const BOOK_FORMATS = [
  "pdf",
  "epub",
  "mobi",
  "azw",
  "azw3",
  "fb2",
  "cbz",
  "cbr",
  "txt",
] as const;

export type BookFormat = (typeof BOOK_FORMATS)[number];

export const FORMAT_LABELS: Record<BookFormat, string> = {
  pdf: "PDF",
  epub: "EPUB",
  mobi: "MOBI",
  azw: "AZW",
  azw3: "AZW3",
  fb2: "FB2",
  cbz: "CBZ",
  cbr: "CBR",
  txt: "TXT",
};

export type ImageFormat = "jpeg" | "png" | "webp";

export type JobStatus = "queued" | "running" | "done" | "error" | "canceled";

export type JobStage =
  | "queued"
  | "preparing"
  | "rendering"
  | "packaging"
  | "done"
  | "error"
  | "canceled";

export interface JobOptions {
  imageFormat: ImageFormat;
  /** Output width in pixels; 0 keeps the source page size. */
  width: number;
  /** JPEG/WebP quality, 50-100. Ignored for PNG. */
  quality: number;
  grayscale: boolean;
  /** 1-based range such as "1-20,30,40-". Empty means all pages. */
  pageRange: string;
  /** source: alongside the input book; library: app share; custom: picked folder. */
  output: "source" | "library" | "custom";
  outputPath?: string;
  /** Keep the folder of page images. Exactly one of keepPages/zip is true. */
  keepPages: boolean;
  /** Create a ZIP archive. Exactly one of keepPages/zip is true. */
  zip: boolean;
}

export interface PublicJobOptions extends Omit<JobOptions, "outputPath"> {
  outputPath?: string;
}

export interface JobProgress {
  percent: number;
  current: number;
  total: number;
  stage: JobStage;
  message?: string;
}

export interface JobInputInfo {
  name: string;
  size: number;
  format: BookFormat;
  source: "upload" | "fnos";
}

export interface JobOutputInfo {
  /** Absolute path of the image folder. */
  dir: string;
  /** Absolute path of the ZIP archive, when created. */
  zip?: string;
  /** User-facing path supplied by the fnOS path conversion API. */
  semanticDir?: string;
  /** User-facing path of the ZIP archive, when created. */
  semanticZip?: string;
  pageCount: number;
  width: number;
  height: number;
  bytes: number;
  zipBytes?: number;
}

export interface JobError {
  code: string;
  message: string;
}

export interface Job {
  id: string;
  uid: number;
  username: string;
  createdAt: string;
  updatedAt: string;
  status: JobStatus;
  stage: JobStage;
  progress: JobProgress;
  input: JobInputInfo;
  options: PublicJobOptions;
  output?: JobOutputInfo;
  error?: JobError;
}

export interface CreateJobRequest {
  input: { uploadId?: string; path?: string };
  name?: string;
  options?: Partial<JobOptions> & { password?: string };
}

export interface UploadRecord {
  id: string;
  uid: number;
  path: string;
  name: string;
  size: number;
  format: BookFormat;
  createdAt: string;
}

export interface UserInfo {
  uid: number;
  username: string;
  isAdmin: boolean;
}

export interface FnosInfo {
  gateway: boolean;
  apiAvailable: boolean;
}

export interface PublicConfig {
  appName: string;
  version: string;
  basePath: string;
  user: UserInfo;
  fnos: FnosInfo;
  formats: BookFormat[];
  formatLabels: Record<BookFormat, string>;
  defaults: JobOptions;
  limits: {
    maxUploadBytes: number;
    maxPages: number;
    minWidth: number;
    maxWidth: number;
    concurrency: number;
  };
  widthPresets: number[];
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

export interface JobEventPayload {
  type: "job";
  job: Job;
}
