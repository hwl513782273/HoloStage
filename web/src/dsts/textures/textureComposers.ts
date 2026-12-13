// Viewer-side texture composers.
//
// The exporter binds raw atlases (post-M5) - no pre-composed PNGs in the
// GLB. Composers run as a pre-pass after `GLTFLoader.parse()` resolves and
// before `EffectsManager.setRoot()`, walking every material and recomposing
// the in-game looks the exporter used to bake.
//
// Three named recipes live here:
//   - MatcapComposer       - swizzle e01h.alpha -> RGB on materials bound
//                            through the in-game `InnerGrowAValue` slot.
//   - PbrComposer          - swap a01m's channel layout (G->metalness,
//                            1-R->roughness) into the glTF-spec layout that
//                            `MeshStandardMaterial` expects.
//   - EyeOverlayComposer   - no-op detector. The real per-pixel rasterizer
//                            (b01 + optional p01/b01p iris + a01 via
//                            UV1/UV2/UV3) runs at load time in
//                            `eyeOverlayBake.ts`; this only counts matching
//                            materials for telemetry. See
//                            `notes/canonical_extras_spec.md`.
//
// Composers are slot-dispatched, not shader-hash-dispatched: a viewer that
// only knows the canonical extras schema (texture_slots / vertex_streams /
// uniforms) can run the same recipes against any compliant GLB. See the
// design thesis in CLAUDE.md.

import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  getDstsExtras,
  getDstsTextureIndex,
  getDstsTextureSlot,
  getDstsUniform,
  hasDstsVertexStream,
  isExpressionEmissiveMaterial,
} from '@shaders/shaderRegistry';
import {
  decodeUnpremultiplied,
  pixelTexture,
  texturePixels,
  type PixelData,
} from '@shaders/textures/textureDecode';

interface MaterialWithMaps {
  map?: THREE.Texture | null;
  metalnessMap?: THREE.Texture | null;
  roughnessMap?: THREE.Texture | null;
}

type SwizzlePixel = (
  r: number,
  g: number,
  b: number,
  a: number,
) => [number, number, number, number];

/**
 * Pass every pixel of `pixels` through `swizzlePixel` (in place) and wrap the result in a
 * texture sampled like `template`, the texture it replaces. `swizzlePixel(r, g, b, a)`
 * returns the new `[r, g, b, a]` tuple.
 */
function swizzledTexture(
  pixels: PixelData,
  template: THREE.Texture,
  swizzlePixel: SwizzlePixel,
): THREE.Texture {
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = swizzlePixel(data[i], data[i + 1], data[i + 2], data[i + 3]);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  const out = pixelTexture(pixels);
  out.colorSpace = template.colorSpace;
  out.flipY = template.flipY;
  out.wrapS = template.wrapS;
  out.wrapT = template.wrapT;
  out.minFilter = template.minFilter;
  out.magFilter = template.magFilter;
  return out;
}

/**
 * Recolor `src` by passing every pixel through `swizzlePixel`. `src.image` must be loaded
 * (it will be - GLTFLoader resolves images before scene assembly).
 */
function recolorTexture(src: THREE.Texture, swizzlePixel: SwizzlePixel): THREE.Texture | null {
  const pixels = texturePixels(src);
  return pixels ? swizzledTexture(pixels, src, swizzlePixel) : null;
}

/**
 * Matcap composer.
 *
 * Recipe (verified against the exporter's pre-bake at
 * `eyes.compose_matcap_texture`): the source e01h atlas is `(R, G, B, A) =
 * (white, white, white, highlights)`. Three's `MeshMatcapMaterial` reads
 * RGB and ignores alpha - without the swizzle every iris hemisphere is
 * solid white. Output is `(R, G, B, A) = (A, A, A, 255)` of the source.
 */
/**
 * Recolor `src` through `cache`, so materials that share a source atlas share
 * ONE composed texture instead of each minting an identical copy. GLTFLoader
 * hands every material referencing the same glTF texture the SAME THREE.Texture
 * instance, so keying on that instance collapses the duplicates. Load-bearing on
 * memory: a chr with 8 reflective materials over 2 mask atlases was building 8
 * full-size (2048^2) metalness/reflect canvases instead of 2 - ~128 MB of
 * redundant GPU textures that pushed memory-constrained (mobile) GPUs over their
 * budget. Disposal already dedupes shared textures via its `seen` set.
 */
function cachedRecolor(
  cache: Map<THREE.Texture, THREE.Texture>,
  src: THREE.Texture,
  swizzlePixel: SwizzlePixel,
): THREE.Texture | null {
  const hit = cache.get(src);
  if (hit) return hit;
  const built = recolorTexture(src, swizzlePixel);
  if (built) cache.set(src, built);
  return built;
}

/**
 * Recolor from the source atlas's UN-PREMULTIPLIED PNG bytes rather than from
 * GLTFLoader's decoded `THREE.Texture.image`. `recolorTexture` reads the image
 * back through a canvas2D `getImageData`, which un-premultiplies by the source
 * alpha - and browsers round that division differently. Data atlases that carry
 * sub-255 alpha (e.g. a01m, whose alpha runs 0..155 on EVERY texel) thus come
 * back with browser-divergent noise in their RGB data channels: scrambled
 * metalness/roughness, visible as splotchy bands in the debug views. Decoding
 * the bytes directly (`decodeUnpremultiplied` -> pngDecode) sidesteps the
 * round-trip entirely.
 *
 * Attributes (colorSpace/flipY/wrap/filters) are copied from `template` so the
 * output matches the texture GLTFLoader wired; the layout matches
 * `recolorTexture` (both top-down native PNG order) so only the corrected pixel
 * values differ. Returns null if the bytes can't be decoded (caller falls back
 * to `recolorTexture`).
 */
async function recolorFromBytes(
  gltf: GLTF,
  texIdx: number,
  template: THREE.Texture,
  swizzlePixel: SwizzlePixel,
): Promise<THREE.Texture | null> {
  const decoded = await decodeUnpremultiplied(gltf, texIdx);
  return decoded ? swizzledTexture(decoded, template, swizzlePixel) : null;
}

function applyMatcapComposer(
  mat: THREE.Material,
  cache: Map<THREE.Texture, THREE.Texture>,
): boolean {
  // Matcap is identified by the InnerGrowAValue slot binding.
  const e01hStem = getDstsTextureSlot(mat, 'InnerGrowAValue');
  if (!e01hStem) return false;
  const m = mat as MaterialWithMaps;
  if (!m.map) return false;
  const swizzled = cachedRecolor(cache, m.map, (_r, _g, _b, a) => [a, a, a, 255]);
  if (!swizzled) return false;
  m.map = swizzled;
  mat.needsUpdate = true;
  return true;
}

/**
 * PBR composer.
 *
 * Recipe (verified against `eyes.bake_pbr_metal_rough_atlases`): DSTS
 * encodes its PBR atlas (`a01m`) as `(R, G, B) = (1 - roughness, metalness,
 * unused)`. glTF expects `(R, G, B) = (unused, roughness, metalness)`.
 * Recolor in place so `MeshStandardMaterial.metalnessMap` /
 * `.roughnessMap` (both pointing at the same texture) read the spec-
 * compliant channels.
 *
 * The companion `a01s` (specular intensity) atlas isn't wired through
 * glTF's `MeshStandardMaterial`; future work could surface it via
 * `KHR_materials_specular` or a custom shader. Until then `a01s` stays
 * recorded in `extras.dsts.texture_slots.BackBufferSampler` for
 * inspection.
 */
async function applyPbrComposer(
  mat: THREE.Material,
  gltf: GLTF | undefined,
  cache: Map<THREE.Texture, THREE.Texture>,
): Promise<boolean> {
  const m = mat as MaterialWithMaps;
  if (!m.metalnessMap) return false;
  const src = m.metalnessMap;
  // Pack: glTF channel R unused, G=roughness, B=metalness.
  const swizzle = (
    r: number,
    g: number,
    _b: number,
    _a: number,
  ): [number, number, number, number] => {
    const roughness = 255 - r; // 1 - source.R per Zeak's plugin
    const metalness = g; // source.G
    return [0, roughness, metalness, 255];
  };
  // GLTFLoader maps the same source atlas into BOTH .metalnessMap and
  // .roughnessMap and hands materials sharing that atlas the SAME THREE.Texture,
  // so key the composed-output cache on it to build once per source atlas.
  let recolored = cache.get(src) ?? null;
  if (!recolored) {
    // Prefer the un-premultiplied byte path: a01m carries sub-255 alpha on
    // every texel, which the canvas2D round-trip in `recolorTexture` scrambles
    // per-browser (see recolorFromBytes). Fall back to the canvas path when the
    // source texture index isn't resolvable (exports without texture_indices).
    const texIdx = gltf ? getDstsTextureIndex(mat, 'OverlayMaskSampler') : null;
    recolored =
      (gltf && texIdx !== null ? await recolorFromBytes(gltf, texIdx, src, swizzle) : null) ??
      recolorTexture(src, swizzle);
    if (!recolored) return false;
    recolored.colorSpace = THREE.NoColorSpace;
    cache.set(src, recolored);
  }
  m.metalnessMap = recolored;
  m.roughnessMap = recolored;
  mat.needsUpdate = true;
  return true;
}

/**
 * Eye-overlay composer (no-op detector).
 *
 * The real per-pixel rasterizer lives in `eyeOverlayBake.ts` and runs at
 * load time from `viewer.ts` (it's async + needs the GLTF parser to decode
 * source PNGs straight from the buffer, neither of which fits this
 * synchronous slot-walking pass). This stub only counts the eye-overlay
 * materials so the composer telemetry reports them; it touches nothing.
 *
 * Predicate matches `isEyeOverlayMaterial` in `eyeOverlayBake.ts`: a `b01`
 * family stem, iris (`p01`/`b01p`) optional.
 */
function applyEyeOverlayComposer(mat: THREE.Material): boolean {
  const slots = getDstsExtras(mat)?.texture_slots;
  if (!slots) return false;
  return Object.values(slots).some((s) => s.endsWith('b01'));
}

/**
 * Resolve the `LightPixelProj` atlas straight off `extras.dsts.texture_indices`
 * for a material whose glTF `emissiveTexture` was never written.
 *
 * The instance `getDependency` hands back is the parser's shared cache entry.
 * It was never assigned to a material slot, so it still carries the loader's
 * default (non-color) color space - and a slot assignment is exactly what sets
 * that. We clone before stamping `SRGBColorSpace` so the mutation can't reach
 * any other consumer of the same texture, and cache per index so a mirrored
 * eye pair shares one clone instead of minting two GPU uploads of one atlas.
 */
async function resolveEmissiveMap(
  mat: THREE.Material,
  gltf: GLTF | undefined,
  cache: Map<number, THREE.Texture>,
): Promise<THREE.Texture | null> {
  if (!gltf) return null;
  const idx = getDstsTextureIndex(mat, 'LightPixelProj');
  if (idx === null) return null;
  const hit = cache.get(idx);
  if (hit) return hit;
  const src = (await gltf.parser.getDependency('texture', idx).catch(() => null)) as
    | THREE.Texture
    | null
    | undefined;
  if (!src) return null;
  const tex = src.clone();
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cache.set(idx, tex);
  return tex;
}

/**
 * Emissive composer.
 *
 * The exporter binds the in-game emission atlas (the `*em` stem on the
 * `LightPixelProj` slot) and the glTF exporter wires it into the material's
 * `emissiveTexture` - but with a white `emissiveFactor` and the default
 * intensity of 1, which ignores the canonical per-material tint and strength.
 *
 * DXBC disassembly of alphamon's body `_fp.shad` (chr416 mesh 1, verified
 * 2026-05-28) confirms the in-game combine: `out += emTex.rgb *
 * EmissiveIntensity.rgb * EmissiveSampler`, added post-lighting. The two
 * uniforms pack into one constant vec4 (`cb0[1018]`): `.xyz` is the RGB tint
 * (DSTS names it `EmissiveIntensity`), `.w` is the scalar strength (DSTS
 * names it `EmissiveSampler` - the sampler/uniform-pair naming quirk; see
 * project_dsts_uniform_names). That maps one-to-one onto Three's `emissive`
 * (color) x `emissiveIntensity` (scalar) x `emissiveMap`, so we override the
 * two scalars the glTF exporter left at their defaults and leave the already-
 * wired `emissiveMap` in place.
 *
 * `EmissiveSampler` is `0` on a handful of materials (emission authored but
 * disabled) - we honor it, which zeroes the glow exactly as the game does.
 *
 * The `emissiveMap` is NOT assumed to be pre-wired. `extras.dsts` is the
 * contract; the glTF `emissiveTexture` is only a convenience mirror of it, and
 * on 26 materials (13 models: phantomon, bakemon, orochimon, ...) that mirror is
 * missing while the atlas itself is embedded and named by `texture_indices`.
 * Those are the mirrored eye-pair cards whose cluster holds BOTH a `b01` and a
 * `p01`; the exporter routes them down an eye-overlay path that returns before
 * it resolves the emission slot, so `emissiveTexture` never gets written and the
 * eyes render with no glow at all. The engine does emit them - every chr fp does
 * `color += t2 x cb0[1018].xyz x cb0[1018].w` (RenderDoc ancientwisemon eid 515
 * reads that register bit-identical to the payload) - so we resolve the slot
 * ourselves rather than depend on exporter-side wiring.
 */
async function applyEmissiveComposer(
  mat: THREE.Material,
  gltf: GLTF | undefined,
  cache: Map<number, THREE.Texture>,
): Promise<boolean> {
  // Slot signature: the in-game LightPixelProj binding carries the em atlas.
  if (!getDstsTextureSlot(mat, 'LightPixelProj')) return false;
  const std = mat as THREE.MeshStandardMaterial;
  // MeshBasicMaterial (and similar) have no emissive channel - bail.
  if (!(std.emissive instanceof THREE.Color)) return false;

  if (!std.emissiveMap) {
    const resolved = await resolveEmissiveMap(mat, gltf, cache);
    if (resolved) std.emissiveMap = resolved;
  }

  const tint = getDstsUniform(mat, 'EmissiveIntensity');
  if (tint && tint.length) {
    // Canonical 3-component RGB tint. Values are linear shader multipliers,
    // so write them straight into Three's linear working space (no sRGB
    // decode). A 1-component value is treated as grayscale.
    const r = tint[0] ?? 1;
    const g = tint.length >= 3 ? (tint[1] ?? 1) : r;
    const b = tint.length >= 3 ? (tint[2] ?? 1) : r;
    std.emissive.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
  }
  const strength = getDstsUniform(mat, 'EmissiveSampler');
  if (strength && strength.length) {
    std.emissiveIntensity = strength[0];
  }
  // Eye-emissive atlases (the iris/sclera expression glow on the small eye/face
  // meshes) are 4-row expression atlases sampled via UV2. The glTF exporter wires
  // every emissiveTexture to texCoord 0 (UV0), so for these we re-point the map at
  // channel 1; `EyeOverlayScrollEffect` then walks the active expression row via
  // the same UV2.v offset. The channel/offset live on the shared THREE.Texture, so
  // the bloom proxy inherits both for free. Gate on the em atlas being an
  // EXPRESSION overlay, NOT merely "the mesh has a UV2 stream": meramon-family fire
  // bodies also carry UV2, and the game samples their a01em body glow on UV0 (RE) -
  // repointing it to UV2 tiled the whole atlas across the body.
  if (std.emissiveMap && hasDstsVertexStream(mat, 'UV2') && isExpressionEmissiveMaterial(mat)) {
    std.emissiveMap.channel = 1;
  }
  mat.needsUpdate = true;
  return true;
}

/**
 * Emissive-decal composer.
 *
 * Some meshes are pure emissive decals: the in-game `LightPixelProj`
 * emissive atlas IS the base map, with no diffuse / normal companions
 * (Lucemon Shadowlord's seven "sin" sigils - chr435 `crest*` meshes). The
 * atlas is fully opaque, but its black background is meant to read as
 * transparent and the colored sigil as opaque + emissive - i.e. it's a
 * color key, not a stored alpha channel.
 *
 * Derive per-pixel alpha from the atlas's max channel (HSV value) so black
 * drops to alpha 0 and any saturated sigil color stays at alpha 1 (a
 * straight luminance would under-weight pure red / blue sigils). The result
 * rides on `alphaMap`; the companion double-sided BLEND catalog `shade`
 * entry flips `transparent` on so the key takes effect. Emissive tint /
 * strength are left to `applyEmissiveComposer`.
 */
function applyEmissiveDecalComposer(
  mat: THREE.Material,
  cache: Map<THREE.Texture, THREE.Texture>,
): boolean {
  if (!getDstsTextureSlot(mat, 'LightPixelProj')) return false;
  // A bound Bumpiness means the material has a real diffuse/normal surface -
  // the em atlas is an additive top-up there (body / eye glow), not a decal.
  if (getDstsTextureSlot(mat, 'Bumpiness')) return false;
  const std = mat as THREE.MeshStandardMaterial;
  const src = std.map ?? std.emissiveMap;
  if (!src) return false;
  const alpha = cachedRecolor(cache, src, (r, g, b) => {
    const v = Math.max(r, g, b);
    return [v, v, v, 255];
  });
  if (!alpha) return false;
  // alphaMap is data, not color, and must sample through the same UV set
  // as the source atlas. Three reads alpha from the green channel.
  alpha.colorSpace = THREE.NoColorSpace;
  alpha.channel = src.channel;
  alpha.needsUpdate = true;
  std.alphaMap = alpha;
  mat.needsUpdate = true;
  return true;
}

/**
 * Run every composer over the scene. Returns a per-composer count of
 * materials touched (useful for smoke tests + perf logging).
 */
export interface ComposerResult {
  readonly matcap: number;
  readonly pbr: number;
  readonly eyeOverlay: number;
  readonly emissive: number;
  readonly emissiveDecal: number;
  readonly wallMs: number;
}

export async function applyTextureComposers(
  root: THREE.Object3D,
  gltf?: GLTF,
): Promise<ComposerResult> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let matcap = 0;
  let pbr = 0;
  let eyeOverlay = 0;
  let emissive = 0;
  let emissiveDecal = 0;
  // Collect unique materials up front: the PBR composer decodes source bytes
  // asynchronously (see recolorFromBytes), which can't run inside the sync
  // `traverse` callback.
  const seen = new Set<THREE.Material>();
  const mats: THREE.Material[] = [];
  root.traverse((node) => {
    if (!(node as THREE.Mesh).isMesh) return;
    const mesh = node as THREE.Mesh;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of list) {
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      mats.push(mat);
    }
  });
  // Composed-texture caches keyed by SOURCE atlas: materials sharing a source
  // reuse one composed output instead of each minting a full-size duplicate.
  const matcapCache = new Map<THREE.Texture, THREE.Texture>();
  const pbrCache = new Map<THREE.Texture, THREE.Texture>();
  const decalCache = new Map<THREE.Texture, THREE.Texture>();
  // Keyed by glTF texture INDEX, not by source texture: the emissive fallback
  // resolves an atlas the material has no THREE.Texture handle for yet.
  const emissiveCache = new Map<number, THREE.Texture>();
  for (const mat of mats) {
    if (applyMatcapComposer(mat, matcapCache)) matcap++;
    else if (await applyPbrComposer(mat, gltf, pbrCache)) pbr++;
    if (applyEyeOverlayComposer(mat)) eyeOverlay++;
    // Emissive coexists with the diffuse/PBR look (it's an additive
    // top-up), so run it independently of the matcap/pbr branch.
    if (await applyEmissiveComposer(mat, gltf, emissiveCache)) emissive++;
    // Pure emissive decals (no diffuse) key their alpha from the atlas.
    if (applyEmissiveDecalComposer(mat, decalCache)) emissiveDecal++;
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { matcap, pbr, eyeOverlay, emissive, emissiveDecal, wallMs: t1 - t0 };
}
