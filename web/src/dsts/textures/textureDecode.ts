// Shared texture-byte decoding for the load-time bakes/composers.
//
// The canonical PNG -> ImageBitmap -> drawImage(canvas2D) -> getImageData
// pipeline is LOSSY for any texel whose alpha is < 255: canvas2D stores
// pixels premultiplied, so getImageData has to un-premultiply
// (`RGB_out = round(premult_RGB * 255 / alpha)`), and browsers round that
// division differently. At alpha=0 the RGB is destroyed outright; at partial
// alpha it comes back with browser-divergent noise. That is fatal for atlases
// that pack DATA (metalness/roughness, normal maps, eye-overlay padding) into
// RGB while carrying a non-opaque alpha channel - the data reads back
// scrambled, and differently per browser.
//
// `decodeUnpremultiplied` sidesteps the round-trip by decoding the PNG bytes
// straight from the GLB buffer (the `decodePng` parser at the bottom of this
// file), giving byte-exact, browser-invariant channels. It falls back to the
// lossy canvas path only for PNG variants `decodePng` doesn't handle.

import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface PixelData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray<ArrayBuffer>;
}

export async function resolveTextureByIndex(
  gltf: GLTF,
  idx: number,
): Promise<THREE.Texture | null> {
  try {
    const tex = (await gltf.parser.getDependency('texture', idx)) as THREE.Texture;
    return tex ?? null;
  } catch {
    return null;
  }
}

/**
 * Decode the PNG bytes backing a glTF texture via our manual PNG parser
 * (`decodePng`, below). Bypasses the canvas2D drawImage -> getImageData round-trip
 * whose un-premultiply mangles RGB on any sub-255-alpha texel (zeroed at
 * alpha=0; browser-divergent noise at partial alpha).
 *
 * Falls back to GLTFLoader's decoded `texture.image` (still canvas2D-routed and
 * thus lossy) when the manual decode can't run - non-PNG, non-RGBA, or
 * buffer-view missing.
 */
export async function decodeUnpremultiplied(gltf: GLTF, texIdx: number): Promise<PixelData | null> {
  const texMeta = gltf.parser.json.textures?.[texIdx] as { source?: number } | undefined;
  const sourceIdx = texMeta?.source;
  const imageJson =
    sourceIdx !== undefined
      ? (gltf.parser.json.images?.[sourceIdx] as
          | { bufferView?: number; mimeType?: string }
          | undefined)
      : undefined;
  const bvIdx = imageJson?.bufferView;
  if (bvIdx !== undefined) {
    try {
      const buf = (await gltf.parser.getDependency('bufferView', bvIdx)) as ArrayBuffer;
      const decoded = await decodePng(buf);
      if (decoded) return { width: decoded.width, height: decoded.height, data: decoded.pixels };
    } catch {
      // Fall through to GLTFLoader's already-decoded image.
    }
  }
  // Fallback path: route through GLTFLoader's already-decoded
  // ImageBitmap -> canvas2D -> getImageData. Lossy at sub-255-alpha pixels but
  // covers PNG variants `decodePng` doesn't handle (paletted, 16-bit,
  // interlaced) and non-PNG mimes.
  const tex = await resolveTextureByIndex(gltf, texIdx);
  return tex ? texturePixels(tex) : null;
}

/**
 * A texture uploaded straight from `pixels`, sampled like a glTF texture (trilinear, mipmapped,
 * glTF's top-down rows). The load-time bakes build their outputs this way rather than through a
 * `<canvas>`: the array is the only CPU copy, where a canvas would hold a second full-size copy
 * (and Safari caps total canvas memory). Callers copy any other sampler state from the texture
 * they replace.
 */
export function pixelTexture(pixels: PixelData): THREE.DataTexture {
  const tex = new THREE.DataTexture(pixels.data, pixels.width, pixels.height);
  tex.flipY = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** The pixels behind a loaded texture: a `pixelTexture`'s own array (copied, so the caller
 *  may write to it), or an image read back through a throwaway canvas. The canvas path is
 *  lossy wherever alpha < 255 (canvas2D stores premultiplied), so prefer
 *  `decodeUnpremultiplied` when the glTF texture index is known. */
export function texturePixels(tex: THREE.Texture): PixelData | null {
  const img = tex.image as
    | (CanvasImageSource & { width?: number; height?: number; data?: unknown })
    | undefined;
  if (!img || !img.width || !img.height) return null;
  if (img.data instanceof Uint8ClampedArray || img.data instanceof Uint8Array) {
    return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  }
  const canvas = textureToCanvas(tex);
  if (!canvas) return null;
  const pixels = readPixelData(canvas);
  // Free the backing store now rather than at the next GC.
  canvas.width = 0;
  canvas.height = 0;
  return pixels;
}

/** Decodes a glTF texture's pixels, as `decodeUnpremultiplied` does. */
export type PixelDecoder = (texIdx: number) => Promise<PixelData | null>;

/**
 * A `decodeUnpremultiplied` that decodes each texture once and hands every later caller
 * the same pixels. Several materials often bind the same 2048^2 atlases, and each decode
 * costs both time and a full-size copy in memory. Callers share the arrays, so they must
 * only read them.
 */
export function createPixelDecoder(gltf: GLTF): PixelDecoder {
  const decoded = new Map<number, Promise<PixelData | null>>();
  return (texIdx) => {
    let pixels = decoded.get(texIdx);
    if (!pixels) {
      pixels = decodeUnpremultiplied(gltf, texIdx);
      decoded.set(texIdx, pixels);
    }
    return pixels;
  };
}

/**
 * Render a loaded `THREE.Texture` into a 2D canvas so we can read its pixel
 * data. `tex.image` must be an `ImageBitmap`/`HTMLImageElement`/
 * `HTMLCanvasElement` - GLTFLoader resolves images before this runs.
 */
function textureToCanvas(tex: THREE.Texture): HTMLCanvasElement | null {
  const img = tex.image as CanvasImageSource & { width?: number; height?: number };
  if (!img) return null;
  const w = img.width;
  const h = img.height;
  if (!w || !h) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  return canvas;
}

function readPixelData(canvas: HTMLCanvasElement): PixelData | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, data: img.data };
}

// ---------------------------------------------------------------------------
// Minimal PNG -> raw RGBA decoder (was pngDecode.ts; merged here as its only
// consumer).
//
// Why we have this when the browser already decodes PNGs: the canonical
// PNG -> ImageBitmap -> drawImage(canvas2D) -> getImageData pipeline is LOSSY
// for pixels with alpha=0 and non-zero RGB. The browser's canvas2D
// implementations effectively premultiply alpha at the drawImage step,
// then divide-by-zero during getImageData's un-premultiply pass - leaving
// (0, 0, 0, 0) where the PNG actually authored (R, G, B, 0).
//
// The eye-overlay bake's initial canvas needs to preserve those alpha=0
// RGB values so the rasterizer can leave them as the safety-net
// background color for pixels outside any mesh triangle. The old Python
// compose_eye_overlay_texture used `b01.copy()` which doesn't
// premultiply; this decoder restores that behavior in JS.
//
// Supports the only PNG variants `glb_bundle.py` produces: 8-bit
// truecolor with alpha (color type 6, bit depth 8). Doesn't handle
// paletted, grayscale, 16-bit, or interlaced PNGs - they aren't in
// our pipeline. Bails out for anything else.

interface DecodedPng {
  readonly width: number;
  readonly height: number;
  /** RGBA bytes, row-major, top-down. Length = width x height x 4. */
  readonly pixels: Uint8ClampedArray<ArrayBuffer>;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

async function decodePng(bytes: ArrayBuffer | Uint8Array): Promise<DecodedPng | null> {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (buf.length < 8) return null;
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== PNG_SIGNATURE[i]) return null;
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Uint8Array[] = [];

  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length =
      (buf[offset] << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3];
    const type = String.fromCharCode(
      buf[offset + 4],
      buf[offset + 5],
      buf[offset + 6],
      buf[offset + 7],
    );
    const dataStart = offset + 8;
    if (type === 'IHDR') {
      if (length !== 13) return null;
      width =
        (buf[dataStart] << 24) |
        (buf[dataStart + 1] << 16) |
        (buf[dataStart + 2] << 8) |
        buf[dataStart + 3];
      height =
        (buf[dataStart + 4] << 24) |
        (buf[dataStart + 5] << 16) |
        (buf[dataStart + 6] << 8) |
        buf[dataStart + 7];
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
      // Truecolor + alpha (RGBA), 8-bit, non-interlaced is all our bundler
      // emits. Other combos: defer to the canvas2D path (lossy at alpha=0).
      if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) return null;
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataStart + length));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataStart + length + 4; // skip data + 4-byte CRC
  }

  if (!width || !height || idatChunks.length === 0) return null;

  const compressed = concat(idatChunks);
  const inflated = await inflate(compressed);
  if (!inflated) return null;

  // Unfilter scanlines. For RGBA 8-bit, bpp = 4. Each row is prefixed by
  // a 1-byte filter type, followed by width*4 raw bytes.
  const bpp = 4;
  const stride = width * bpp;
  const expected = height * (stride + 1);
  if (inflated.length < expected) return null;

  const pixels = new Uint8ClampedArray(width * height * 4);
  const prevRow = new Uint8Array(stride);
  const curRow = new Uint8Array(stride);
  let srcOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = inflated[srcOff++];
    for (let x = 0; x < stride; x++) {
      const raw = inflated[srcOff++];
      const left = x >= bpp ? curRow[x - bpp] : 0;
      const up = prevRow[x];
      const upLeft = x >= bpp ? prevRow[x - bpp] : 0;
      let value: number;
      switch (filter) {
        case 0: // None
          value = raw;
          break;
        case 1: // Sub
          value = (raw + left) & 0xff;
          break;
        case 2: // Up
          value = (raw + up) & 0xff;
          break;
        case 3: // Average
          value = (raw + ((left + up) >> 1)) & 0xff;
          break;
        case 4: {
          // Paeth
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          value = (raw + predictor) & 0xff;
          break;
        }
        default:
          return null;
      }
      curRow[x] = value;
    }
    pixels.set(curRow, y * stride);
    prevRow.set(curRow);
  }

  return { width, height, pixels };
}

function concat(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function inflate(zlibBytes: Uint8Array): Promise<Uint8Array | null> {
  // DecompressionStream('deflate') consumes zlib-wrapped DEFLATE - the
  // exact format PNG's IDAT uses.
  try {
    const stream = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(zlibBytes);
          controller.close();
        },
      }),
    ).body!.pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}
