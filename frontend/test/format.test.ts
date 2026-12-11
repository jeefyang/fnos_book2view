import { describe, expect, it } from "vitest";
import {
  fileExtension,
  formatBytes,
  formatDuration,
  shortSemanticPath,
  statusTone,
} from "../src/lib/format";
import { DEFAULT_OPTIONS, loadOptions, saveOptions } from "../src/lib/storage";

describe("format helpers", () => {
  it("formats byte sizes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(undefined)).toBe("—");
  });

  it("shortens semantic paths on POSIX and Windows", () => {
    expect(shortSemanticPath("/vol1/1000/books/demo.pdf", 18)).toBe("…/books/demo.pdf");
    expect(shortSemanticPath("D:\\data\\books\\demo.pdf", 18)).toBe("…/books/demo.pdf");
    expect(shortSemanticPath("short.pdf")).toBe("short.pdf");
    expect(shortSemanticPath(undefined)).toBe("");
  });

  it("maps statuses to tones", () => {
    expect(statusTone("running")).toBe("active");
    expect(statusTone("done")).toBe("success");
    expect(statusTone("error")).toBe("danger");
    expect(statusTone("canceled")).toBe("neutral");
  });

  it("reads file extensions", () => {
    expect(fileExtension("book.epub")).toBe("EPUB");
    expect(fileExtension("book")).toBe("BOOK");
  });

  it("formats durations", () => {
    expect(formatDuration(1200)).toBe("1 秒");
    expect(formatDuration(65_000)).toBe("1 分 5 秒");
  });
});

describe("option storage", () => {
  it("persists non-path options and resets custom output", () => {
    expect(loadOptions().width).toBe(DEFAULT_OPTIONS.width);
    saveOptions({
      ...DEFAULT_OPTIONS,
      width: 1654,
      output: "custom",
      outputPath: "/vol1/books/out",
    });
    const loaded = loadOptions();
    expect(loaded.width).toBe(1654);
    expect(loaded.output).toBe("custom");
    expect(loaded.outputPath).toBeUndefined();
  });
});
