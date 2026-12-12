import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PathError,
  isSubPath,
  normalizeUserPath,
  outputBaseName,
  pageFileName,
  safeFileName,
  safeStem,
} from "../src/util/paths.js";

describe("path utilities", () => {
  it("rejects traversal and control characters", () => {
    expect(() => normalizeUserPath("/vol1/books/../secret.pdf")).toThrow(PathError);
    expect(() => normalizeUserPath("relative/book.pdf")).toThrow(PathError);
    expect(() => normalizeUserPath("/vol1/book\u0000.pdf")).toThrow(PathError);
    expect(() => normalizeUserPath("")).toThrow(PathError);
  });

  it("normalizes absolute paths", () => {
    const result = normalizeUserPath("/vol1/books/demo.pdf");
    expect(path.isAbsolute(result)).toBe(true);
    expect(result.replace(/\\/g, "/")).toContain("demo.pdf");
  });

  it("checks sub paths safely", () => {
    const root = path.resolve("/vol1/books");
    expect(isSubPath(root, path.resolve("/vol1/books/a.pdf"))).toBe(true);
    expect(isSubPath(root, path.resolve("/vol1/books"))).toBe(true);
    expect(isSubPath(root, path.resolve("/vol1/books2/a.pdf"))).toBe(false);
    expect(isSubPath(root, path.resolve("/vol1/secret.pdf"))).toBe(false);
  });

  it("sanitizes file names without breaking CJK", () => {
    expect(safeStem("《三体》第一部.pdf")).toBe("《三体》第一部");
    expect(safeStem("a/b:c?.pdf")).toBe("b c");
    expect(safeStem("...")).toBe("book");
    expect(safeFileName("../../etc/passwd")).not.toContain("..");
    expect(safeFileName("书籍.epub")).toBe("书籍.epub");
  });

  it("creates page names", () => {
    expect(pageFileName(0, "jpeg")).toBe("page-00000001.jpg");
    expect(pageFileName(41, "png")).toBe("page-00000042.png");
    expect(pageFileName(9, "webp")).toBe("page-00000010.webp");
  });

  it("creates stable output names", () => {
    expect(outputBaseName("A Book.pdf")).toBe("A Book");
    expect(outputBaseName("...")).toBe("book");
  });
});
