import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import yazl from "yazl";

export interface EpubChapter {
  title: string;
  html: string;
}

export interface EpubImage {
  /** Absolute source path on disk. */
  file: string;
  /** Entry name relative to the EPUB root, e.g. "images/0001.jpg". */
  name: string;
}

export interface BuildEpubOptions {
  title: string;
  language?: string;
  chapters: EpubChapter[];
  css?: string;
  images?: EpubImage[];
  outputPath: string;
}

const IMAGE_MEDIA: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
};

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripUnsafeHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/\son\w+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son\w+\s*=\s*'[^']*'/gi, "");
}

async function writeZip(
  outputPath: string,
  build: (zip: yazl.ZipFile) => Promise<void>,
): Promise<void> {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const zip = new yazl.ZipFile();
  const tmp = `${outputPath}.tmp-${crypto.randomUUID()}`;
  const stream = fsSync.createWriteStream(tmp);
  const done = new Promise<void>((resolve, reject) => {
    stream.on("close", resolve);
    stream.on("error", reject);
    zip.outputStream.on("error", reject);
  });
  zip.outputStream.pipe(stream);
  try {
    await build(zip);
    zip.end();
    await done;
    await fs.rename(tmp, outputPath);
  } catch (err) {
    zip.end();
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

export async function buildEpub(options: BuildEpubOptions): Promise<void> {
  if (options.chapters.length === 0) throw new Error("EPUB 没有可写入的章节");
  const css =
    options.css ||
    `html,body{margin:0;padding:0}
body{font-family:"Noto Serif CJK SC","Source Han Serif SC","Songti SC",serif;line-height:1.75;color:#1b2430;padding:32px 36px;font-size:18px}
h1{font-size:1.5em;line-height:1.35;margin:0 0 1.1em;text-align:center}
p{margin:0 0 0.85em;text-indent:2em;word-break:break-word}
p.noindent{text-indent:0}
img{max-width:100%;height:auto}
.title-page{display:flex;align-items:center;justify-content:center;height:100%;text-align:center}
.title-page h1{font-size:2em}`;

  const chapters = options.chapters.map((chapter, index) => ({
    ...chapter,
    id: `ch${String(index + 1).padStart(4, "0")}`,
    fileName: `text/ch${String(index + 1).padStart(4, "0")}.xhtml`,
  }));
  const images = (options.images || []).filter((image) => IMAGE_MEDIA[path.extname(image.name).toLowerCase()]);

  const manifestImages = images
    .map((image, index) => {
      const media = IMAGE_MEDIA[path.extname(image.name).toLowerCase()];
      return `<item id="img${index}" href="${escapeXml(image.name)}" media-type="${media}"/>`;
    })
    .join("\n    ");

  const manifestChapters = chapters
    .map(
      (chapter) =>
        `<item id="${chapter.id}" href="${chapter.fileName}" media-type="application/xhtml+xml"/>`,
    )
    .join("\n    ");

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escapeXml(options.title || "Book")}</dc:title>
    <dc:language>${escapeXml(options.language || "zh-CN")}</dc:language>
    <dc:identifier id="bookid">urn:uuid:${crypto.randomUUID()}</dc:identifier>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="style" href="styles/main.css" media-type="text/css"/>
    ${manifestChapters}
    ${manifestImages}
  </manifest>
  <spine toc="ncx">
    ${chapters.map((chapter) => `<itemref idref="${chapter.id}"/>`).join("\n    ")}
  </spine>
</package>`;

  const navPoints = chapters
    .map(
      (chapter, index) => `    <navPoint id="nav${index + 1}" playOrder="${index + 1}">
      <navLabel><text>${escapeXml(chapter.title || `第 ${index + 1} 节`)}</text></navLabel>
      <content src="${chapter.fileName}"/>
    </navPoint>`,
    )
    .join("\n");

  const ncx = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:${crypto.randomUUID()}"/></head>
  <docTitle><text>${escapeXml(options.title || "Book")}</text></docTitle>
  <navMap>
${navPoints}
  </navMap>
</ncx>`;

  const container = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  await writeZip(options.outputPath, async (zip) => {
    zip.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
    zip.addBuffer(Buffer.from(container), "META-INF/container.xml");
    zip.addBuffer(Buffer.from(opf), "OEBPS/content.opf");
    zip.addBuffer(Buffer.from(ncx), "OEBPS/toc.ncx");
    zip.addBuffer(Buffer.from(css), "OEBPS/styles/main.css");
    for (const chapter of chapters) {
      const xhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8"/>
  <title>${escapeXml(chapter.title)}</title>
  <link rel="stylesheet" type="text/css" href="../styles/main.css"/>
</head>
<body>
${stripUnsafeHtml(chapter.html)}
</body>
</html>`;
      zip.addBuffer(Buffer.from(xhtml), `OEBPS/${chapter.fileName}`);
    }
    for (const image of images) {
      zip.addFile(image.file, `OEBPS/${image.name}`);
    }
  });
}

/** Build a CBZ archive from a list of image files, preserving their order. */
export async function buildCbz(
  images: { file: string; name: string }[],
  outputPath: string,
): Promise<void> {
  if (images.length === 0) throw new Error("压缩包中没有图片");
  await writeZip(outputPath, async (zip) => {
    for (const [index, image] of images.entries()) {
      const ext = path.extname(image.name).toLowerCase() || ".jpg";
      zip.addFile(image.file, `page-${String(index + 1).padStart(8, "0")}${ext}`);
    }
  });
}

export function splitTextIntoChapters(text: string, title: string): EpubChapter[] {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\u0000/g, "").trim();
  if (!normalized) return [];

  const headingPattern =
    /^(?:\s*)(第[0-9一二三四五六七八九十百千万零〇两]+[章节回卷部篇集]|Chapter\s+[0-9IVXLC]+|CHAPTER\s+[0-9IVXLC]+|序章|楔子|后记|尾声|番外)(?:[^\n]{0,40})$/gm;
  const matches = [...normalized.matchAll(headingPattern)];
  const sections: { title: string; body: string }[] = [];

  if (matches.length >= 2) {
    const firstStart = matches[0]?.index ?? 0;
    const preface = normalized.slice(0, firstStart).trim();
    if (preface) sections.push({ title: "前言", body: preface });
    for (let i = 0; i < matches.length; i += 1) {
      const start = matches[i]!.index ?? 0;
      const end = i + 1 < matches.length ? matches[i + 1]!.index ?? normalized.length : normalized.length;
      const block = normalized.slice(start, end).trim();
      if (!block) continue;
      const newline = block.indexOf("\n");
      const heading = (newline >= 0 ? block.slice(0, newline) : block).trim();
      const body = newline >= 0 ? block.slice(newline + 1).trim() : "";
      sections.push({ title: heading, body });
    }
  } else {
    const paragraphs = normalized.split(/\n{2,}/).filter((p) => p.trim());
    let current = "";
    let index = 1;
    const flush = () => {
      if (!current.trim()) return;
      sections.push({ title: `第 ${index} 节`, body: current });
      current = "";
      index += 1;
    };
    for (const paragraph of paragraphs) {
      if (current.length + paragraph.length > 6000 && current.length > 0) flush();
      current += `${paragraph}\n\n`;
    }
    flush();
  }

  return sections.map((section, index) => {
    const paragraphs = section.body
      .split(/\n{2,}|\n(?=\s*[^\s])/)
      .map((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").trim())
      .filter(Boolean);
    const heading = index === 0 && matches.length < 2 ? title : section.title;
    const body = paragraphs
      .map((paragraph, pIndex) => {
        const indent = pIndex === 0 ? " class=\"noindent\"" : "";
        return `<p${indent}>${escapeXml(paragraph)}</p>`;
      })
      .join("\n");
    return {
      title: heading,
      html: `<h1>${escapeXml(heading)}</h1>\n${body}`,
    };
  });
}
