#!/usr/bin/env node
/**
 * Build the installable fnOS .fpk package:
 *   1. build the Vue UI into app/ui
 *   2. bundle the Node server into server/dist
 *   3. stage production dependencies into app/server
 *   4. run fnpack build --nosign
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);

function run(command, args, extraEnv = {}) {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with ${result.status}`);
  }
}

async function copyDir(from, to) {
  await fsp.rm(to, { recursive: true, force: true });
  await fsp.cp(from, to, { recursive: true });
}

function findFnpack() {
  const candidates = [
    process.env.FN_PACK,
    path.join(root, ".tools", process.platform === "win32" ? "fnpack.exe" : "fnpack"),
    path.join(root, ".tools", "fnpack"),
    "fnpack",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate.includes(path.sep) || candidate.includes("/")) {
      if (fs.existsSync(candidate)) return candidate;
      continue;
    }
    const probe = spawnSync(candidate, ["--help"], { stdio: "ignore", shell: process.platform === "win32" });
    if (probe.status === 0) return candidate;
  }
  throw new Error(
    "找不到 fnpack。请从 https://developer.fnnas.com/docs/cli/fnpack/ 下载对应平台的 fnpack，" +
      "放到 .tools/fnpack（Windows 为 .tools/fnpack.exe），或设置 FN_PACK 环境变量。",
  );
}

function readString(buffer, offset, length) {
  const end = buffer.indexOf(0, offset);
  const stop = end === -1 || end > offset + length ? offset + length : end;
  return buffer.subarray(offset, stop).toString("utf8");
}

function readOctal(buffer, offset, length) {
  const text = readString(buffer, offset, length).trim();
  if (!text) return 0;
  const value = Number.parseInt(text, 8);
  return Number.isFinite(value) ? value : 0;
}

function parseTar(buffer) {
  const entries = [];
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 0x30);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > buffer.length) throw new Error("fpk 归档被截断");
    entries.push({
      name: prefix ? `${prefix}/${name}` : name,
      mode: readOctal(header, 100, 8),
      uid: readOctal(header, 108, 8),
      gid: readOctal(header, 116, 8),
      mtime: readOctal(header, 136, 12),
      type,
      linkname: readString(header, 157, 100),
      data: buffer.subarray(dataStart, dataEnd),
    });
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function writeOctal(buffer, offset, length, value) {
  const text = Math.max(0, value).toString(8).padStart(length - 1, "0");
  buffer.write(text.slice(0, length - 1), offset, "ascii");
  buffer[offset + length - 1] = 0;
}

function writeHeader(entry) {
  const header = Buffer.alloc(512, 0);
  let name = entry.name;
  let prefix = "";
  if (Buffer.byteLength(name) > 100) {
    const slash = name.lastIndexOf("/", 155);
    if (slash <= 0) throw new Error(`归档路径过长：${name}`);
    prefix = name.slice(0, slash);
    name = name.slice(slash + 1);
    if (Buffer.byteLength(prefix) > 155 || Buffer.byteLength(name) > 100) {
      throw new Error(`归档路径过长：${entry.name}`);
    }
  }
  header.write(name, 0, 100, "utf8");
  writeOctal(header, 100, 8, entry.mode);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, entry.data.length);
  writeOctal(header, 136, 12, entry.mtime);
  header.fill(0x20, 148, 156);
  header[156] = entry.type.charCodeAt(0);
  if (entry.linkname) header.write(entry.linkname, 157, 100, "utf8");
  header.write("ustar", 257, 5, "ascii");
  header[262] = 0;
  header.write("00", 263, 2, "ascii");
  if (prefix) header.write(prefix, 345, 155, "utf8");
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(sum.toString(8).padStart(6, "0"), 148, 6, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function writeTar(entries) {
  const parts = [];
  for (const entry of entries) {
    parts.push(writeHeader(entry));
    if (entry.data.length > 0) {
      parts.push(entry.data);
      const pad = (512 - (entry.data.length % 512)) % 512;
      if (pad) parts.push(Buffer.alloc(pad, 0));
    }
  }
  parts.push(Buffer.alloc(1024, 0));
  return Buffer.concat(parts);
}

function normalizedMode(name, type) {
  if (type === "5" || name.endsWith("/")) return 0o755;
  if (name === "cmd" || name.startsWith("cmd/")) return 0o755;
  return 0o644;
}

/** fnpack on Windows writes 0666/0777; rewrite modes to the fnOS conventions. */
function normalizePackage(file) {
  const raw = fs.readFileSync(file);
  const outerGzip = raw.length > 1 && raw[0] === 0x1f && raw[1] === 0x8b;
  const outer = parseTar(outerGzip ? zlib.gunzipSync(raw) : raw);
  let appArchive = null;
  for (const entry of outer) {
    if (entry.name === "app.tgz") {
      const compressed =
        entry.data.length > 1 && entry.data[0] === 0x1f && entry.data[1] === 0x8b;
      const tar = compressed ? zlib.gunzipSync(entry.data) : Buffer.from(entry.data);
      const offset = { value: 0 };
      while (offset.value + 512 <= tar.length) {
        const header = tar.subarray(offset.value, offset.value + 512);
        if (header.every((byte) => byte === 0)) break;
        const type = String.fromCharCode(header[156] || 0x30);
        const mode = type === "5" ? 0o755 : 0o644;
        writeOctal(header, 100, 8, mode);
        header.fill(0x20, 148, 156);
        let sum = 0;
        for (const byte of header) sum += byte;
        header.write(sum.toString(8).padStart(6, "0"), 148, 6, "ascii");
        header[154] = 0;
        header[155] = 0x20;
        const size = readOctal(header, 124, 12);
        offset.value += 512 + Math.ceil(size / 512) * 512;
      }
      entry.data = compressed ? zlib.gzipSync(tar, { level: 9 }) : tar;
      appArchive = entry;
    }
    entry.mode = normalizedMode(entry.name, entry.type);
  }
  if (!appArchive) throw new Error("fpk 中缺少 app.tgz");
  const packed = writeTar(outer);
  fs.writeFileSync(file, outerGzip ? zlib.gzipSync(packed, { level: 9 }) : packed);

  const check = parseTar(outerGzip ? zlib.gunzipSync(fs.readFileSync(file)) : fs.readFileSync(file));
  for (const entry of check) {
    const expected = normalizedMode(entry.name, entry.type);
    if (entry.mode !== expected) {
      throw new Error(`归档权限修复失败：${entry.name} 为 ${entry.mode.toString(8)}`);
    }
  }
  console.log("✓ 已修复 fpk 内文件权限（目录 0755，文件 0644，cmd 脚本 0755）");
}

async function main() {
  for (const required of ["manifest", "config/privilege", "config/resource", "ICON.PNG", "ICON_256.PNG"]) {
    if (!fs.existsSync(path.join(root, required))) {
      throw new Error(`缺少打包必需文件：${required}`);
    }
  }
  for (const [icon, expected] of [["ICON.PNG", 64], ["ICON_256.PNG", 256]]) {
    const png = fs.readFileSync(path.join(root, icon));
    if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
      throw new Error(`${icon} 不是 PNG 文件`);
    }
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (width !== expected || height !== expected) {
      throw new Error(`${icon} 必须是 ${expected}×${expected}，当前为 ${width}×${height}`);
    }
  }

  run("npm", ["--prefix", "frontend", "run", "build"]);
  run("npm", ["--prefix", "server", "run", "build"]);

  const appServer = path.join(root, "app", "server");
  await copyDir(path.join(root, "server", "dist"), path.join(appServer, "dist"));
  await fsp.copyFile(path.join(root, "server", "package.json"), path.join(appServer, "package.json"));
  const lock = path.join(root, "server", "package-lock.json");
  if (!fs.existsSync(lock)) throw new Error("缺少 server/package-lock.json");
  await fsp.copyFile(lock, path.join(appServer, "package-lock.json"));

  run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", "app/server"]);

  const wasm = path.join(appServer, "node_modules", "mupdf", "dist", "mupdf-wasm.wasm");
  if (!fs.existsSync(wasm)) throw new Error("生产依赖中缺少 MuPDF WASM 文件");

  const nativeBinaries = [];
  const scan = async (dir) => {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await scan(full);
      else if (entry.name.endsWith(".node")) nativeBinaries.push(full);
    }
  };
  await scan(path.join(appServer, "node_modules"));
  if (nativeBinaries.length > 0) {
    throw new Error(`检测到架构相关二进制，manifest.platform=all 不再成立：\n${nativeBinaries.join("\n")}`);
  }

  const fnpack = findFnpack();
  await fsp.mkdir(path.join(root, "dist"), { recursive: true });
  const signArgs = process.env.FN_PACK_SIGN === "1" ? [] : ["--nosign"];
  run(fnpack, ["build", ...signArgs]);

  const candidates = (await fsp.readdir(root)).filter((name) => name.endsWith(".fpk"));
  if (candidates.length === 0) throw new Error("fnpack 未生成 .fpk 文件");
  const latest = candidates
    .map((name) => ({ name, time: fs.statSync(path.join(root, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time)[0];
  normalizePackage(path.join(root, latest.name));
  const target = path.join(root, "dist", latest.name);
  await fsp.rm(target, { force: true });
  await fsp.rename(path.join(root, latest.name), target);
  const stat = await fsp.stat(target);
  console.log(`\n✓ 打包完成：${path.relative(root, target)} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error(`\n打包失败：${err.message}`);
  process.exit(1);
});
