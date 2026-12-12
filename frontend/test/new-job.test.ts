import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import type { PublicConfig } from "@shared/types";

const mocks = vi.hoisted(() => ({
  createJob: vi.fn(),
  createJobsBatch: vi.fn(),
  scanFolder: vi.fn(),
  inspectPath: vi.fn(),
  uploadFile: vi.fn(),
  pickBookPath: vi.fn(),
  pickFolderPath: vi.fn(),
  pickOutputDir: vi.fn(),
}));

function job(id: string, name: string) {
  return {
    id,
    uid: 1,
    username: "tester",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: "queued",
    stage: "queued",
    progress: { percent: 0, current: 0, total: 0, stage: "queued" },
    input: { name, size: 1000, format: "pdf", source: "fnos" },
    options: {},
    output: {},
  };
}

mocks.createJob.mockImplementation(async () => job("job-1", "demo.pdf"));
mocks.inspectPath.mockImplementation(async () => ({
  ok: true,
  kind: "input" as const,
  format: "pdf",
  name: "demo.pdf",
  size: 2048,
  semanticPath: "存储空间1/books/demo.pdf",
}));

vi.mock("../src/lib/api", () => ({
  createJob: mocks.createJob,
  createJobsBatch: mocks.createJobsBatch,
  scanFolder: mocks.scanFolder,
  inspectPath: mocks.inspectPath,
  uploadFile: mocks.uploadFile,
  ApiError: class ApiError extends Error {},
}));

vi.mock("../src/lib/trim", () => ({
  pickBookPath: mocks.pickBookPath,
  pickFolderPath: mocks.pickFolderPath,
  pickOutputDir: mocks.pickOutputDir,
}));

import NewJobPanel from "../src/components/NewJobPanel.vue";

const config: PublicConfig = {
  appName: "book2view",
  version: "1.1.0",
  basePath: "/app/book2view",
  user: { uid: 1, username: "tester", isAdmin: true },
  fnos: { gateway: false, apiAvailable: false },
  formats: ["pdf", "epub", "mobi", "azw", "azw3", "fb2", "cbz", "cbr", "txt"],
  formatLabels: {
    pdf: "PDF",
    epub: "EPUB",
    mobi: "MOBI",
    azw: "AZW",
    azw3: "AZW3",
    fb2: "FB2",
    cbz: "CBZ",
    cbr: "CBR",
    txt: "TXT",
  },
  defaults: {
    imageFormat: "jpeg",
    width: 1240,
    quality: 90,
    grayscale: false,
    pageRange: "",
    output: "source",
    keepPages: true,
    zip: false,
  },
  limits: {
    maxUploadBytes: 512 * 1024 * 1024,
    maxPages: 4000,
    minWidth: 480,
    maxWidth: 4000,
    concurrency: 1,
  },
  widthPresets: [0, 1080, 1240, 1654, 2480],
};

describe("NewJobPanel", () => {
  it("chooses a fnOS file and creates a job", async () => {
    const wrapper = mount(NewJobPanel, {
      props: {
        config,
        sdkAvailable: true,
        standalone: false,
        authResult: {
          kind: "input",
          status: "success",
          paths: ["/vol1/books/demo.pdf"],
        },
      },
    });
    await flushPromises();
    expect(mocks.inspectPath).toHaveBeenCalledWith("/vol1/books/demo.pdf", "input");
    expect(wrapper.text()).toContain("demo.pdf");
    expect(wrapper.text()).toContain("存储空间1/books/demo.pdf");

    const start = wrapper.findAll("button").find((button) => button.text().includes("开始转换"));
    expect(start?.attributes("disabled")).toBeUndefined();
    await start!.trigger("click");
    await flushPromises();
    expect(mocks.createJob).toHaveBeenCalledTimes(1);
    expect(mocks.createJob.mock.calls[0]![0]).toMatchObject({
      input: { path: "/vol1/books/demo.pdf" },
      options: { output: "source", width: 1240 },
    });
    expect(wrapper.emitted("created")).toHaveLength(1);
    wrapper.unmount();
  });

  it("scans a folder and creates batch jobs", async () => {
    mocks.pickFolderPath.mockResolvedValue({ paths: ["/vol1/books"] });
    mocks.scanFolder.mockResolvedValue({
      dir: "/vol1/books",
      semanticDir: "存储空间1/books",
      books: [
        { name: "a.pdf", path: "/vol1/books/a.pdf", size: 1000, format: "pdf", semanticPath: "存储空间1/books/a.pdf" },
        { name: "b.epub", path: "/vol1/books/b.epub", size: 2000, format: "epub", semanticPath: "存储空间1/books/b.epub" },
      ],
    });
    mocks.createJobsBatch.mockResolvedValue({
      jobs: [job("job-a", "a.pdf"), job("job-b", "b.epub")],
      errors: [],
    });
    const wrapper = mount(NewJobPanel, {
      props: { config, sdkAvailable: true, standalone: false, authResult: null },
    });
    const scan = wrapper.findAll("button").find((button) => button.text().includes("扫描文件夹批量转换"));
    await scan!.trigger("click");
    await flushPromises();
    expect(mocks.pickFolderPath).toHaveBeenCalled();
    expect(mocks.scanFolder).toHaveBeenCalledWith("/vol1/books");
    expect(wrapper.text()).toContain("a.pdf");
    expect(wrapper.text()).toContain("b.epub");
    expect(wrapper.text()).toContain("已选 2 / 2 本");

    const batch = wrapper.findAll("button").find((button) => button.text().includes("批量转换 2 本"));
    await batch!.trigger("click");
    await flushPromises();
    expect(mocks.createJobsBatch).toHaveBeenCalledTimes(1);
    expect(mocks.createJobsBatch.mock.calls[0]![0]).toEqual(["/vol1/books/a.pdf", "/vol1/books/b.epub"]);
    expect(wrapper.emitted("created-batch")).toHaveLength(1);
    wrapper.unmount();
  });

  it("requires an output directory for custom output", async () => {
    const wrapper = mount(NewJobPanel, {
      props: { config, sdkAvailable: true, standalone: false, authResult: null },
    });
    await wrapper.findAll("button").find((button) => button.text().includes("选择目录"))!.trigger("click");
    const start = wrapper.findAll("button").find((button) => button.text().includes("开始转换"));
    expect(start?.attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });
});
