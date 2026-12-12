import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import yauzl from "yauzl";
import {
  CanceledError,
  ConversionError,
  convertBook,
  type EngineRequest,
} from "../src/conversion/engine.js";
import type { BookFormat, JobOptions } from "../../shared/types.js";

const fixture = (name: string) => path.resolve("test/fixtures", name);
const root = path.join(os.tmpdir(), `book2view-engine-${process.pid}`);

beforeAll(async () => {
  await fs.mkdir(root, { recursive: true });
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const BASE_OPTIONS: JobOptions = {
  imageFormat: "jpeg",
  width: 700,
  quality: 80,
  grayscale: false,
  pageRange: "",
  output: "library",
  keepPages: true,
  zip: false,
};

async function run(
  name: string,
  format: BookFormat,
  optionsPatch: Partial<JobOptions & { password?: string }> = {},
  canceledAfterFirstPage = false,
): Promise<{
  dir: string;
  request: EngineRequest;
  result: Awaited<ReturnType<typeof convertBook>>;
}> {
  const dir = await fs.mkdtemp(path.join(root, `${format}-`));
  const request: EngineRequest = {
    jobId: `test-${format}`,
    sourcePath: fixture(name),
    sourceName: name,
    format,
    workDir: path.join(dir, "work"),
    outputDir: path.join(dir, "pages"),
    zipPath: path.join(dir, "book.zip"),
    options: { ...BASE_OPTIONS, ...optionsPatch },
    maxPages: 4000,
    maxTextChars: 4_000_000,
  };
  let rendered = 0;
  const result = await convertBook(
    request,
    (progress) => {
      if (progress.stage === "rendering" && progress.current > 0) {
        rendered += 1;
        if (canceledAfterFirstPage && rendered === 1) {
          // The next page loop observes cancellation.
          request.options.pageRange = request.options.pageRange || "";
        }
      }
    },
    () => canceledAfterFirstPage && rendered >= 1,
  );
  return { dir, request, result };
}

async function zipEntries(file: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      const names: string[] = [];
      zip.on("entry", (entry: yauzl.Entry) => {
        names.push(entry.fileName);
        zip.readEntry();
      });
      zip.on("end", () => resolve(names));
      zip.on("error", reject);
      zip.readEntry();
    });
  });
}

describe("conversion engine", () => {
  it("converts a PDF and writes metadata", async () => {
    const { dir, request, result } = await run("sample.pdf", "pdf");
    expect(result.pageCount).toBe(3);
    expect(result.width).toBe(700);
    expect(result.height).toBeGreaterThan(900);
    expect(result.zipBytes).toBeUndefined();
    const files = await fs.readdir(request.outputDir);
    expect(files.filter((name) => name.endsWith(".jpg"))).toHaveLength(3);
    expect(files).toContain("book2view.json");
    const meta = JSON.parse(await fs.readFile(path.join(request.outputDir, "book2view.json"), "utf8"));
    expect(meta.pageCount).toBe(3);
    expect(meta.format).toBe("pdf");
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("converts CBZ image pages", async () => {
    const { dir, request, result } = await run("sample.cbz", "cbz");
    expect(result.pageCount).toBe(3);
    expect((await fs.readdir(request.outputDir)).filter((f) => f.endsWith(".jpg"))).toHaveLength(3);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("converts TXT with chapter detection", async () => {
    const { dir, request, result } = await run("sample.txt", "txt");
    expect(result.pageCount).toBeGreaterThanOrEqual(2);
    expect((await fs.readdir(request.outputDir)).length).toBeGreaterThan(2);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("converts FB2", async () => {
    const { dir, result } = await run("sample.fb2", "fb2");
    expect(result.pageCount).toBeGreaterThanOrEqual(1);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("converts EPUB and MOBI into many pages", async () => {
    for (const [name, format] of [
      ["frankenstein.epub", "epub"],
      ["frankenstein.mobi", "mobi"],
    ] as const) {
      const { dir, result } = await run(name, format);
      expect(result.pageCount, `${format} page count`).toBeGreaterThan(50);
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("converts AZW3 via KF8 to EPUB", async () => {
    const { dir, result } = await run("pride-and-prejudice.azw3", "azw3");
    expect(result.pageCount).toBeGreaterThan(50);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("applies a page range and PNG output", async () => {
    const { dir, request, result } = await run("sample.pdf", "pdf", {
      pageRange: "2",
      imageFormat: "png",
    });
    expect(result.pageCount).toBe(1);
    const files = await fs.readdir(request.outputDir);
    expect(files).toContain("page-00000001.png");
    const png = await fs.readFile(path.join(request.outputDir, "page-00000001.png"));
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("supports grayscale output", async () => {
    const { dir, request, result } = await run("sample.pdf", "pdf", { grayscale: true });
    expect(result.pageCount).toBe(3);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("can produce only a zip", async () => {
    const { dir, request, result } = await run("sample.pdf", "pdf", {
      keepPages: false,
      zip: true,
    });
    expect(result.bytes).toBe(0);
    expect(result.zipBytes).toBeGreaterThan(0);
    await expect(fs.stat(request.outputDir)).rejects.toBeTruthy();
    const entries = await zipEntries(request.zipPath);
    expect(entries).toContain("page-00000003.jpg");
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("can keep the source page size", async () => {
    const { dir, result } = await run("sample.pdf", "pdf", { width: 0 });
    expect(result.width).toBeGreaterThan(0);
    expect(result.width).not.toBe(700);
    expect(result.height).toBeGreaterThan(result.width);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("encodes WebP images", async () => {
    const { dir, request, result } = await run("sample.pdf", "pdf", { imageFormat: "webp" });
    expect(result.pageCount).toBe(3);
    const files = (await fs.readdir(request.outputDir)).filter((name) => name.endsWith(".webp"));
    expect(files).toHaveLength(3);
    const webp = await fs.readFile(path.join(request.outputDir, files[0]!));
    expect(webp.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(webp.subarray(8, 12).toString("ascii")).toBe("WEBP");
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("requires the correct password for encrypted PDFs", async () => {
    await expect(run("encrypted.pdf", "pdf")).rejects.toMatchObject({ code: "PASSWORD_REQUIRED" });
    await expect(run("encrypted.pdf", "pdf", { password: "wrong" })).rejects.toMatchObject({
      code: "BAD_PASSWORD",
    });
    const { dir, result } = await run("encrypted.pdf", "pdf", { password: "pass123" });
    expect(result.pageCount).toBe(1);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("can be canceled between pages", async () => {
    await expect(run("sample.pdf", "pdf", {}, true)).rejects.toBeInstanceOf(CanceledError);
  });

  it("reports corrupted files", async () => {
    const dir = await fs.mkdtemp(path.join(root, "corrupt-"));
    const bad = path.join(dir, "bad.pdf");
    await fs.writeFile(bad, "%PDF-1.7\nnot really a pdf");
    await expect(
      convertBook(
        {
          jobId: "bad",
          sourcePath: bad,
          sourceName: "bad.pdf",
          format: "pdf",
          workDir: path.join(dir, "work"),
          outputDir: path.join(dir, "pages"),
          zipPath: path.join(dir, "out.zip"),
          options: BASE_OPTIONS,
          maxPages: 100,
          maxTextChars: 1_000_000,
        },
        () => undefined,
        () => false,
      ),
    ).rejects.toBeInstanceOf(ConversionError);
    await fs.rm(dir, { recursive: true, force: true });
  });
});
