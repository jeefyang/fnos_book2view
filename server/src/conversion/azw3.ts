import fs from "node:fs/promises";
import path from "node:path";
import { initKf8File } from "@lingo-reader/mobi-parser";
import { buildEpub, escapeXml, type EpubChapter, type EpubImage } from "./epub.js";

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|svg)$/i;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (current: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  await walk(dir);
  return out;
}

async function waitForResources(dir: string): Promise<string[]> {
  let stable = 0;
  let previous = -1;
  for (let i = 0; i < 30; i += 1) {
    const files = await listFiles(dir);
    if (files.length === previous) stable += 1;
    else stable = 0;
    previous = files.length;
    if (stable >= 3 && files.length > 0) return files;
    await sleep(100);
  }
  return listFiles(dir);
}

function rewriteResources(html: string, imageNames: Set<string>): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/\s(on\w+)\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/\b(src|href)\s*=\s*(["'])([^"']+)\2/gi, (match, attr, quote, value) => {
      const base = path.basename(String(value).replace(/[?#].*$/, ""));
      if (imageNames.has(base)) return `${attr}=${quote}../images/${base}${quote}`;
      if (attr.toLowerCase() === "href" && /^[a-z]+:/i.test(String(value))) return match;
      return match;
    });
}

function inlineCss(css: string, imageNames: Set<string>): string {
  return css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (match, quote, value) => {
    const base = path.basename(String(value).replace(/[?#].*$/, ""));
    if (imageNames.has(base)) return `url("../images/${base}")`;
    return match;
  });
}

export interface Azw3Result {
  title: string;
  chapters: number;
  images: number;
}

/**
 * Convert a KF8 (AZW3) book into a temporary, MuPDF-renderable EPUB.
 * The parser extracts resources to a directory; we rebuild a clean EPUB so
 * styling and images survive the conversion.
 */
export async function convertAzw3ToEpub(
  sourcePath: string,
  workDir: string,
  outputPath: string,
  fallbackTitle: string,
  maxChars = 4_000_000,
): Promise<Azw3Result> {
  const resourceDir = path.join(workDir, "kf8-resources");
  await fs.mkdir(resourceDir, { recursive: true });

  const book = await initKf8File(sourcePath, resourceDir);
  try {
    const metadata = book.getMetadata();
    const title = metadata.title?.trim() || fallbackTitle;
    const spine = book.getSpine();
    if (spine.length === 0) throw new Error("AZW3 中没有可读取的章节");

    const rawChapters: { html: string; css: { href: string }[] }[] = [];
    let totalChars = 0;
    for (const item of spine) {
      const chapter = book.loadChapter(item.id);
      if (!chapter?.html) continue;
      totalChars += chapter.html.length;
      if (totalChars > maxChars) {
        throw new Error(`书籍内容过大（超过 ${Math.round(maxChars / 10000)} 万字），已停止转换`);
      }
      rawChapters.push({ html: chapter.html, css: chapter.css || [] });
    }
    if (rawChapters.length === 0) throw new Error("AZW3 中没有可读取的正文");

    const files = await waitForResources(resourceDir);
    const imageFiles = files.filter((file) => IMAGE_EXT.test(file));
    const cssFiles = files.filter((file) => file.toLowerCase().endsWith(".css"));
    const imageNames = new Set(imageFiles.map((file) => path.basename(file)));

    let css = "";
    for (const cssFile of cssFiles) {
      try {
        css += `\n${await fs.readFile(cssFile, "utf8")}`;
      } catch {
        // Ignore unreadable style sheets.
      }
    }
    css = inlineCss(css, imageNames);

    const baseCss = `
html,body{margin:0;padding:0}
body{font-family:"Noto Serif CJK SC","Source Han Serif SC","Songti SC",serif;line-height:1.75;color:#1b2430;padding:32px 36px;font-size:18px;word-break:break-word}
img{max-width:100%;height:auto}
h1,h2,h3{line-height:1.4}
p{margin:0 0 .8em;text-indent:2em}
`;

    const chapters: EpubChapter[] = rawChapters.map((chapter, index) => ({
      title: `第 ${index + 1} 节`,
      html: rewriteResources(chapter.html, imageNames),
    }));

    const images: EpubImage[] = imageFiles.map((file) => ({
      file,
      name: `images/${path.basename(file)}`,
    }));

    await buildEpub({
      title,
      language: metadata.language || "zh-CN",
      chapters,
      css: `${baseCss}\n${css}`,
      images,
      outputPath,
    });
    return { title, chapters: chapters.length, images: images.length };
  } finally {
    try {
      book.destroy();
    } catch {
      // ignore
    }
  }
}

export function escapeForXhtml(value: string): string {
  return escapeXml(value);
}
