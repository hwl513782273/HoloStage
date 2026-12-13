// Resource disposal helpers. three.js frees nothing automatically when a
// subtree is dropped from the scene, and crucially `Material.dispose()` does
// NOT release the textures the material references (textures can be shared, so
// three leaves that to the caller). Every chr model carries several embedded
// atlases plus runtime-composed CanvasTextures (PBR channel re-pack, eye
// overlay bake) - without explicit texture disposal each switched-away model
// stays resident and RAM climbs linearly across the roster.
//
// `Texture.dispose()` is itself only half the story: it frees the GL handle
// (VRAM) but leaves the CPU-side *source surface* - the decoded `ImageBitmap`
// (GLB textures) or `<canvas>` (our composites) on `texture.image` - for the GC
// to collect whenever it next runs. On Firefox/Waterfox those surfaces are
// native (non-JS-heap) memory; a Waterfox memory profile of a roster flip-through
// showed ~52 MB/model of un-freed image surfaces (process RSS climbing
// monotonically while the JS heap stayed at ~34 MB), because major GCs run only
// a couple of times across tens of seconds of rapid switching. So we release the
// backing deterministically at disposal: `ImageBitmap.close()` / zero the canvas.

import * as THREE from 'three';
import type { EffectDeps } from '@shaders/materialEffect';

/** Every standard texture-bearing slot a three.js material may populate. The
 *  glTF loader and our texture composers only ever write these (never a
 *  ShaderMaterial uniform), so walking them frees every per-model atlas without
 *  touching the global textures (env cube, CLUT ramps) that live in uniforms. */
const MATERIAL_TEXTURE_SLOTS = [
  'map',
  'alphaMap',
  'aoMap',
  'bumpMap',
  'displacementMap',
  'emissiveMap',
  'envMap',
  'lightMap',
  'metalnessMap',
  'normalMap',
  'roughnessMap',
  'specularMap',
  'gradientMap',
  'matcap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'transmissionMap',
  'thicknessMap',
  'iridescenceMap',
  'iridescenceThicknessMap',
  'anisotropyMap',
  'specularColorMap',
  'specularIntensityMap',
] as const;

/**
 * Fully release a per-model texture: free the GL handle (`dispose()`) AND the
 * CPU-side source surface three leaves alive on `texture.image`. Call only on
 * textures that are being permanently dropped (model unload) - never on a shared
 * global, whose backing must survive the switch.
 */
export function disposeTexture(tex: THREE.Texture): void {
  tex.dispose();
  releaseTextureBacking(tex);
}

/** Release a texture's decoded source surface immediately, rather than leaving
 *  it for the next GC. ImageBitmap -> `close()`; canvas -> zero its backing store.
 *  Then drop the reference so the wrapper itself is collectable. */
function releaseSurface(img: unknown): void {
  if (!img || typeof img !== 'object') return;
  if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) {
    img.close();
  } else if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
    // Zeroing the dimensions frees the canvas's backing store now.
    img.width = 0;
    img.height = 0;
  }
}

function releaseTextureBacking(tex: THREE.Texture): void {
  const holder = tex as { image?: unknown; source?: { data?: unknown } };
  const img = holder.image;
  // A CubeTexture's `.image` is an array of 6 face surfaces; a 2D texture's is
  // one surface. Release each so any ImageBitmap is closed now, not at GC.
  if (Array.isArray(img)) img.forEach(releaseSurface);
  else releaseSurface(img);
  holder.image = null;
  if (holder.source) holder.source.data = null;
}

/**
 * Dispose every texture referenced by a material's standard slots, into the
 * shared `seen` set (so a texture shared across materials is disposed once) and
 * skipping anything in `protect` (the global, non-per-model textures that
 * outlive the model). Frees each texture's source backing too. Does NOT dispose
 * the material itself.
 */
export function disposeMaterialTextures(
  mat: THREE.Material,
  protect: ReadonlySet<THREE.Texture>,
  seen: Set<THREE.Texture>,
): void {
  const slotted = mat as unknown as Record<string, unknown>;
  for (const slot of MATERIAL_TEXTURE_SLOTS) {
    const tex = slotted[slot];
    if (tex instanceof THREE.Texture && !protect.has(tex) && !seen.has(tex)) {
      seen.add(tex);
      disposeTexture(tex);
    }
  }
  disposeStashedTextures(mat, protect, seen);
}

/** Per-model textures the DSTS resolve features pull off ORPHANED slots (the
 *  `OverlayNormalSampler` body decal / flame atlas + the `chr_fNNn` flow-noise) and
 *  stash on `material.userData`, then bind as ShaderMaterial UNIFORMS - never on a
 *  standard material slot. The slot walk above can't reach them, so without this
 *  each flame-body / decal atlas stays resident and RAM climbs on every switch.
 *  Same freeing rules (skip `protect`, dedupe via `seen`, release backing). */
function disposeStashedTextures(
  mat: THREE.Material,
  protect: ReadonlySet<THREE.Texture>,
  seen: Set<THREE.Texture>,
): void {
  const ud = mat.userData as Record<string, unknown> | undefined;
  if (!ud) return;
  const stashed = [
    // The overlay stash is a LIST - one entry per composited layer. Spreading it
    // (rather than reading `[0]`) is what keeps a second layer from leaking the
    // moment the resolver starts emitting one.
    ...((ud.dstsOverlayLayers as { tex?: unknown }[] | undefined) ?? []).map((L) => L?.tex),
    (ud.dstsFlowOverlay as { noiseTex?: unknown } | undefined)?.noiseTex,
    (ud.dstsFlowOverlay as { flameTex?: unknown } | undefined)?.flameTex,
  ];
  for (const tex of stashed) {
    if (tex instanceof THREE.Texture && !protect.has(tex) && !seen.has(tex)) {
      seen.add(tex);
      disposeTexture(tex);
    }
  }
}

/** How deep `collectHeldImages` follows plain objects and arrays below a root. A stash
 *  such as `userData.dstsOverlayLayers[i].tex` sits four levels below its material. */
const HELD_IMAGE_DEPTH = 6;

/**
 * Every source image (ImageBitmap, canvas, cube face, ...) behind a texture reachable from
 * `roots`: materials and the plain objects and arrays hanging off them (slots, uniforms,
 * `userData` stashes), and loose textures or holder objects such as a model's texture
 * deps. Deliberately generic rather than a list of known slots and stash keys: what it
 * misses gets freed while still drawn, so a texture parked under a new key must still be
 * found.
 */
export function collectHeldImages(roots: readonly unknown[]): Set<unknown> {
  const images = new Set<unknown>();
  const visited = new Set<object>();
  const visit = (value: unknown, depth: number): void => {
    if (!value || typeof value !== 'object' || visited.has(value) || depth > HELD_IMAGE_DEPTH)
      return;
    visited.add(value);
    if (value instanceof THREE.Texture) {
      const data = value.source.data as unknown;
      if (Array.isArray(data)) data.forEach((face) => images.add(face));
      else if (data) images.add(data);
      return;
    }
    const proto = Object.getPrototypeOf(value) as unknown;
    const walkable =
      value instanceof THREE.Material ||
      Array.isArray(value) ||
      proto === Object.prototype ||
      proto === null;
    if (!walkable) return;
    for (const child of Object.values(value)) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  return images;
}

/** The chr-cel global textures (the env reflection cube + the two toon-ramp
 *  CLUTs) that must not be disposed by the material walk in `disposeNode`: they
 *  live in shader uniforms, not standard material slots, so the walk would never
 *  reach them anyway, but protecting them keeps a stray shared reference safe.
 *  They're per-model now (baked into each glb), so `clearModel` disposes them
 *  explicitly after `disposeNode` returns. */
export function collectProtectedTextures(deps: EffectDeps): ReadonlySet<THREE.Texture> {
  const protect = new Set<THREE.Texture>();
  if (deps.envCube) protect.add(deps.envCube);
  if (deps.celClut) {
    protect.add(deps.celClut.key);
    protect.add(deps.celClut.fill);
  }
  return protect;
}
