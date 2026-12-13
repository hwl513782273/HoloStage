// Load-time reader for the canonical animated material-uniform curves.
//
// DSTS animates material uniforms through a channel space parallel to the bone
// tracks (the `.anim` `a_su` channels). glTF cannot animate a material uniform, so
// the exporter joins those curves with the `.geom` channel table and stamps the
// result on the ANIMATION as `extras.dsts_uniforms` (schema:
// `data/dsts_anim_extras.schema.json`).
//
// Two things make this need its own reader rather than riding the normal
// extras plumbing:
//
//  1. **GLTFLoader DROPS animation extras.** `assignExtrasToUserData` is called for
//     materials / meshes / nodes / textures / scenes / geometry / cameras / lights,
//     but `loadAnimation` just does `new AnimationClip(name, undefined, tracks)`.
//     So `clip.userData` is empty and the payload is unreachable through
//     `gltf.animations` - it has to be read off the raw `gltf.parser.json`.
//  2. **A glTF material index does not identify a THREE.Material.** GLTFLoader
//     clones a material when a primitive needs different settings, so index ->
//     instance is many-to-one. `parser.associations` is the supported reverse map
//     and clones inherit their original's entry, so it resolves every instance.
//
// The curves are stashed on `material.userData` (which ChrCel copies onto the
// ShaderMaterial it swaps in), and driven per-frame by `UniformAnimEffect`.

import type * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

/** One uniform component's authored curve. Times are seconds; values are raw
 *  canonical floats - no resampling, rewrapping or baked rate. */
export interface UniformTrack {
  /** Canonical `uniform_id` (e.g. 68 = OffsetSet1). Dispatch on this, not the name. */
  uniformId: number;
  /** RDEF-correct label, for debugging only - never key off it. */
  uniformName: string;
  /** Which component of the uniform this curve drives (0 = x/r, 1 = y/g, ...). */
  component: number;
  times: readonly number[];
  values: readonly number[];
  /** Last keyframe time; the loop length for this curve. */
  duration: number;
}

/** `material.userData` key holding this material's `UniformTrack[]`. */
export const UNIFORM_TRACKS_KEY = 'dstsUniformTracks';

interface RawChannel {
  material_indices?: number[];
  uniform_id?: number;
  uniform_name?: string;
  component?: number;
  times?: number[];
  values?: number[];
}

/** The always-on effect loop is the model's BASE clip - the suffix-less one whose
 *  name is the entity id (`chr771`), mirroring the body/face bind-clip convention.
 *  In-game it runs continuously underneath whatever skeletal clip is playing. Curves
 *  on a suffixed clip (`chr777_bs01`, `chr096_bv01`) belong to that specific attack
 *  and must NOT play at idle, so they are skipped here. */
function isBaseClipName(name: string): boolean {
  return !name.includes('_');
}

/** Read `extras.dsts_uniforms` off the base clip and stash each channel's curve on
 *  the materials it drives. No-op for a glb without the payload. */
export function stampUniformTracks(gltf: GLTF): void {
  const json = (gltf.parser as { json?: { animations?: unknown[] } }).json;
  const anims = json?.animations;
  if (!Array.isArray(anims) || anims.length === 0) return;

  // glTF material index -> the live THREE.Material instances using it.
  const byIndex = new Map<number, THREE.Material[]>();
  const associations = gltf.parser.associations as Map<object, { materials?: number }>;
  gltf.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const idx = associations.get(mat)?.materials;
      if (idx == null) continue;
      const list = byIndex.get(idx);
      if (list) {
        if (!list.includes(mat)) list.push(mat);
      } else {
        byIndex.set(idx, [mat]);
      }
    }
  });

  for (const anim of anims as { name?: string; extras?: { dsts_uniforms?: unknown } }[]) {
    if (typeof anim.name !== 'string' || !isBaseClipName(anim.name)) continue;
    const payload = anim.extras?.dsts_uniforms as { channels?: RawChannel[] } | undefined;
    const channels = payload?.channels;
    if (!Array.isArray(channels)) continue;

    for (const ch of channels) {
      const { times, values, material_indices: matIdx } = ch;
      if (!Array.isArray(times) || !Array.isArray(values) || !Array.isArray(matIdx)) continue;
      // A curve with mismatched or empty samples is unusable - skip rather than
      // guess, so a malformed payload degrades to "no animation", never to noise.
      if (times.length === 0 || times.length !== values.length) continue;
      const track: UniformTrack = {
        uniformId: ch.uniform_id ?? -1,
        uniformName: ch.uniform_name ?? '',
        component: ch.component ?? 0,
        times,
        values,
        duration: times[times.length - 1],
      };
      for (const i of matIdx) {
        for (const mat of byIndex.get(i) ?? []) {
          const ud = mat.userData as { [UNIFORM_TRACKS_KEY]?: UniformTrack[] };
          (ud[UNIFORM_TRACKS_KEY] ??= []).push(track);
        }
      }
    }
  }
}

/** Sample a curve at `t` seconds, looping over its duration.
 *
 *  Default is a LERP: the engine interpolates these channels - every runtime `cb0`
 *  value read back from a capture is a non-round number sitting between two round
 *  authored keys.
 *
 *  `step` holds each key's value until the next key instead, for a channel whose
 *  values are an INDEX rather than a quantity. A flipbook cell index is the case:
 *  chr805's curves encode a step function as tight key PAIRS (hold the value, then
 *  ramp to the next over ~2 ms), and lerping inside that 2 ms window yields a
 *  FRACTIONAL cell - which makes the card straddle a cell boundary and sample two
 *  different frames spliced together. At 60 Hz a frame lands in one of those windows
 *  often enough to be constant visual noise, and because the 60 Hz frame clock beats
 *  against the 512 fps key grid it arrives in bursts: seconds of clean stepping, then
 *  a run of shredded frames. Measured on the live viewer before this fix - frames
 *  whose cell index was fractional averaged 0.142 of a cell off-grid and were 22x the
 *  median frame-to-frame delta; 222 of the 247 fractional frames were visual spikes. */
export function sampleTrack(track: UniformTrack, t: number, step = false): number {
  const { times, values, duration } = track;
  if (times.length === 1 || duration <= 0) return values[0];
  const time = t % duration;
  // Curves are short (<= ~120 keys) and sampled once per frame, so a linear scan
  // is cheaper than the bookkeeping a cursor would need across loop wraps.
  let hi = 1;
  while (hi < times.length && times[hi] < time) hi++;
  if (hi >= times.length) return values[values.length - 1];
  const lo = hi - 1;
  if (step) return values[lo];
  const span = times[hi] - times[lo];
  if (span <= 0) return values[hi];
  const f = (time - times[lo]) / span;
  return values[lo] + (values[hi] - values[lo]) * f;
}
