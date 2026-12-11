import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { detectBook, UnsupportedFormatError } from "../src/conversion/detect.js";

const fixture = (name: string) => path.resolve("test/fixtures", name);
const tempDir = path.join(os.tmpdir(), `book2view-detect-${process.pid}`);

afterAll(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe("detectBook", () => {
  it.each([
    ["sample.pdf", "pdf"],
    ["frankenstein.epub", "epub"],
    ["frankenstein.mobi", "mobi"],
    ["pride-and-prejudice.azw3", "azw3"],
    ["sample.fb2", "fb2"],
    ["sample.cbz", "cbz"],
    ["sample.txt", "txt"],
    ["encrypted.pdf", "pdf"],
  ] as const)("detects %s as %s", async (name, expected) => {
    const result = await detectBook(fixture(name), name);
    expect(result.format).toBe(expected);
  });

  it("uses signatures when the extension is wrong", async () => {
    const result = await detectBook(fixture("sample.pdf"), "not-a-book.epub");
    expect(result.format).toBe("pdf");
  });

  it("detects a text file without an extension", async () => {
    const result = await detectBook(fixture("sample.txt"), "book");
    expect(result.format).toBe("txt");
  });

  it("rejects unknown binary files", async () => {
    await fs.mkdir(tempDir, { recursive: true });
    const file = path.join(tempDir, "book.bin");
    await fs.writeFile(file, Buffer.from([0x00, 0x01, 0x02, 0x03, 0xfe, 0xff]));
    await expect(detectBook(file, "book.bin")).rejects.toBeInstanceOf(UnsupportedFormatError);
  });
});
