import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { simd } from "wasm-feature-detect";
import encode, { init } from "@jsquash/webp/encode.js";
import type { Pixmap } from "mupdf";

const require = createRequire(import.meta.url);
let ready: Promise<void> | null = null;

interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

type WasmCompiler = {
  compile(bytes: Uint8Array): Promise<unknown>;
};

async function loadEncoder(): Promise<void> {
  if (ready) return ready;
  ready = (async () => {
    const useSimd = await simd();
    const file = useSimd ? "webp_enc_simd.wasm" : "webp_enc.wasm";
    const wasmPath = require.resolve(`@jsquash/webp/codec/enc/${file}`);
    const compiler = (globalThis as unknown as { WebAssembly: WasmCompiler }).WebAssembly;
    const wasm = await compiler.compile(await fs.readFile(wasmPath));
    await (init as unknown as (module: unknown) => Promise<unknown>)(wasm);
  })();
  try {
    await ready;
  } catch (err) {
    ready = null;
    throw err;
  }
}

/** Encode a MuPDF pixmap as WebP without native dependencies. */
export async function encodeWebp(pixmap: Pixmap, quality: number): Promise<Buffer> {
  await loadEncoder();
  const width = pixmap.getWidth();
  const height = pixmap.getHeight();
  const components = pixmap.getNumberOfComponents();
  const stride = pixmap.getStride();
  const source = pixmap.getPixels();
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    let out = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const i = row + x * components;
      if (components === 1) {
        const gray = source[i] ?? 0;
        rgba[out] = gray;
        rgba[out + 1] = gray;
        rgba[out + 2] = gray;
        rgba[out + 3] = 255;
      } else {
        rgba[out] = source[i] ?? 0;
        rgba[out + 1] = source[i + 1] ?? 0;
        rgba[out + 2] = source[i + 2] ?? 0;
        rgba[out + 3] = components > 3 ? source[i + 3] ?? 255 : 255;
      }
      out += 4;
    }
  }

  const result = await (
    encode as unknown as (
      image: RgbaImage,
      options: { quality: number },
    ) => Promise<ArrayBuffer>
  )(
    { data: rgba, width, height },
    { quality: Math.max(0, Math.min(100, Math.round(quality))) },
  );
  return Buffer.from(result);
}
