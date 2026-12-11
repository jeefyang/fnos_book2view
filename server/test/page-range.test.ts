import { describe, expect, it } from "vitest";
import { parsePageRange, PageRangeError } from "../src/conversion/page-range.js";

describe("parsePageRange", () => {
  it("selects every page for an empty range", () => {
    expect(parsePageRange("", 3)).toEqual([0, 1, 2]);
    expect(parsePageRange("   ", 2)).toEqual([0, 1]);
  });

  it("parses single pages, ranges and open ranges", () => {
    expect(parsePageRange("2", 5)).toEqual([1]);
    expect(parsePageRange("1-3", 5)).toEqual([0, 1, 2]);
    expect(parsePageRange("3-", 5)).toEqual([2, 3, 4]);
    expect(parsePageRange("-2", 5)).toEqual([0, 1]);
    expect(parsePageRange("1,3-4,3", 5)).toEqual([0, 2, 3]);
    expect(parsePageRange("5-9", 5)).toEqual([4]);
    expect(parsePageRange("1-2, 4，5", 6)).toEqual([0, 1, 3, 4]);
  });

  it("rejects invalid ranges", () => {
    expect(() => parsePageRange("0", 5)).toThrow(PageRangeError);
    expect(() => parsePageRange("6", 5)).toThrow(PageRangeError);
    expect(() => parsePageRange("4-2", 5)).toThrow(PageRangeError);
    expect(() => parsePageRange("abc", 5)).toThrow(PageRangeError);
    expect(() => parsePageRange("1-", 0)).toThrow(PageRangeError);
    expect(() => parsePageRange("1".repeat(201), 5)).toThrow(PageRangeError);
  });
});
