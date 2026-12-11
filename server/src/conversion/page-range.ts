export class PageRangeError extends Error {
  code = "INVALID_PAGE_RANGE";
}

/**
 * Parse a 1-based page range ("1-3,5,10-") into sorted, unique 0-based indexes.
 * An empty range selects every page. Invalid or inverted ranges are rejected.
 */
export function parsePageRange(spec: string | undefined, totalPages: number): number[] {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    throw new PageRangeError("文档没有可转换的页面");
  }
  const all = Array.from({ length: totalPages }, (_, i) => i);
  const raw = (spec || "").trim();
  if (raw === "") return all;
  if (raw.length > 200) throw new PageRangeError("页码范围过长");

  const picked = new Set<number>();
  for (const part of raw.split(/[,，;\s]+/)) {
    if (!part) continue;
    const match = /^(\d+)?(?:-(\d+)?)?$/.exec(part);
    if (!match) throw new PageRangeError(`无法识别页码范围：${part}`);
    const startRaw = match[1];
    const endRaw = match[2];
    const hasDash = part.includes("-");
    if (!hasDash) {
      const n = Number(startRaw);
      if (!Number.isInteger(n) || n < 1 || n > totalPages) {
        throw new PageRangeError(`页码 ${part} 超出 1-${totalPages}`);
      }
      picked.add(n - 1);
      continue;
    }
    const start = startRaw ? Number(startRaw) : 1;
    const end = endRaw ? Number(endRaw) : totalPages;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end < 1 ||
      start > end ||
      start > totalPages
    ) {
      throw new PageRangeError(`页码范围 ${part} 无效`);
    }
    for (let n = start; n <= Math.min(end, totalPages); n += 1) {
      picked.add(n - 1);
    }
  }
  if (picked.size === 0) throw new PageRangeError("页码范围为空");
  return [...picked].sort((a, b) => a - b);
}
