import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import type { PublicConfig } from "@shared/types";

const mocks = vi.hoisted(() => ({
  createJob: vi.fn(),
  inspectPath: vi.fn(),
  uploadFile: vi.fn(),
}));

mocks.createJob.mockImplementation(async () => ({
  id: "job-1",
  uid: 1,
  username: "tester",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  status: "queued",
  stage: "queued",
  progress: { percent: 0, current: 0, total: 0, stage: "queued" },
  input: { name: "demo.pdf", size: 1000, format: "pdf", source: "fnos" },
  options: {},
  output: {},
}));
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
  inspectPath: mocks.inspectPath,
  uploadFile: mocks.uploadFile,
  ApiError: class ApiError extends Error {},
}));

vi.mock("../src/lib/trim", () => ({
  pickBookPath: vi.fn(),
  pickOutputDir: vi.fn(),
}));

import NewJobPanel from "../src/components/NewJobPanel.vue";

const config: PublicConfig = {
  appName: "book2view",
  version: "1.0.0",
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
    output: "library",
    keepPages: true,
    zip: true,
  },
  limits: {
    maxUploadBytes: 512 * 1024 * 1024,
    maxPages: 4000,
    minWidth: 480,
    maxWidth: 4000,
    concurrency: 1,
  },
  widthPresets: [1080, 1240, 1654, 2480],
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
      options: { output: "library", width: 1240 },
    });
    expect(wrapper.emitted("created")).toHaveLength(1);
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
