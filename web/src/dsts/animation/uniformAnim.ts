// Drive the canonical animated material-uniform curves (extras.dsts_uniforms), read + stashed at
// load, advanced every frame off deps.fireClock. A pure lifecycle effect. Currently applies
// OffsetSet1 (id 68): an ABSOLUTE offset assigned onto ChrCel's uMapOffset seam (V negated; when
// ScaleSet1U is present the offset counts in flipbook cells). Other ids (EmissiveColor/Intensity,
// DiffuseColor, OffsetSet2) are counted by unhandled() but NOT applied - each needs its own
// disassembly pass first. RE: notes/chr-cel-shader-reference.md + dsts-re-appendix.md (chr805 flipbook).

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import { getDstsAlbedoSampler, getDstsUniform } from '@shaders/shaderRegistry';
import {
  UNIFORM_TRACKS_KEY,
  sampleTrack,
  type UniformTrack,
} from '@shaders/animation/uniformTracks';

/** Canonical `uniform_id` for `OffsetSet1` - the eff-card UV offset. */
const OFFSET_SET1 = 68;

interface Entry {
  /** Where this material's animated offset is written. Normally the material's
   *  OWN `uMapOffset` vector - see `privateOffset` for why it cannot be the
   *  texture's shared `offset`. */
  offset: THREE.Vector2;
  /** `ScaleSet1U`, or (1,1). The engine computes `(uv0 + OffsetSet1) * ScaleSet1U`
   *  = `uv0 * Scale + Offset * Scale`, and the shader's form is
   *  `uv0 * uMapRepeat + uMapOffset` - so with uMapRepeat carrying the scale
   *  (chrCel), the offset has to be PRE-MULTIPLIED by it here. */
  scaleU: number;
  scaleV: number;
  /** True when `ScaleSet1U` is present, i.e. OffsetSet1 addresses a sub-rect GRID
   *  and its value is a discrete cell INDEX. Such a channel must be STEPPED, never
   *  interpolated - see `sampleTrack`. */
  flipbook: boolean;
  /** The EMISSIVE map's offset vector, when that map rides the same texcoord as
   *  the diffuse and so must be offset in lockstep. Null when the material has no
   *  emissive, or when it is routed to a different UV channel. */
  emOffset: THREE.Vector2 | null;
  /** Tracks for this material, keyed by component. */
  u: UniformTrack | null;
  v: UniformTrack | null;
}

/** The vector this material's animated offset must be written to.
 *
 *  ChrCel ALIASES `uniforms.uMapOffset` onto the diffuse texture's own `offset`
 *  (so uvScroll can scroll by mutating the texture), but GLTFLoader hands every
 *  material sharing an image+sampler the SAME `THREE.Texture` instance. When
 *  several materials share one atlas AND animate different curves, that alias
 *  makes them fight over one vector and the last writer wins - chr805's 39 smoke
 *  cards share two flipbook atlases across five DELIBERATELY phase-offset groups,
 *  and aliased they all billow in lockstep.
 *
 *  So de-alias on first use: swap in a private copy of the vector. The texture's
 *  own `offset` is left untouched for anything still reading it. Falls back to
 *  the texture's `offset` for a material with no `uMapOffset` uniform (a plain
 *  glTF material, where the offset lives in the texture matrix and per-material
 *  divergence is not expressible anyway). */
function privateOffset(mat: THREE.Material, tex: THREE.Texture): THREE.Vector2 {
  const uni = (mat as THREE.ShaderMaterial).uniforms?.uMapOffset;
  if (!uni) return tex.offset;
  if (uni.value === tex.offset) uni.value = tex.offset.clone();
  return uni.value as THREE.Vector2;
}

/** The UV channel a map is routed to. ChrCel bakes the routing into a define; a
 *  plain glTF material carries it on the texture. Mirrors uvScroll's accessor. */
function uvChannel(mat: THREE.Material, tex: THREE.Texture, which: 'MAP' | 'EM'): number {
  const def = (mat as THREE.ShaderMaterial).defines as Record<string, unknown> | undefined;
  const routed = def?.[`CHR_${which}_UV`];
  if (routed !== undefined) return Number(routed);
  return tex.channel ?? 0;
}

/** The emissive map's private offset vector, when it must move with the diffuse.
 *
 *  An eff card's visible colour is its EMISSIVE - its albedo is multiplied by a
 *  black DiffuseAlpha, so the diffuse contributes only the alpha the screen door
 *  cuts against. Driving `uMapOffset` alone therefore animates the CUTOUT while
 *  the glow sits still (slayerdramon's `eff_swe`). The engine offsets one texcoord
 *  that both maps sample, so the emissive has to move in lockstep.
 *
 *  Guarded on the two maps sharing a UV channel, exactly as uvScroll is: an em
 *  atlas routed to UV1/UV2 (eye-overlay projection) is a DIFFERENT texcoord that
 *  the shader never offsets. Returns null when there is nothing to drive. */
function emissiveOffset(mat: THREE.Material, diffuse: THREE.Texture | null): THREE.Vector2 | null {
  const m = mat as THREE.ShaderMaterial;
  const uni = m.uniforms?.uEmOffset;
  const em = m.uniforms?.uEmissiveMap?.value as THREE.Texture | undefined;
  if (!uni || !em?.isTexture) return null;
  // NOTE: no "em === diffuse" early-out. uvScroll has one because it scrolls by
  // mutating the TEXTURE's offset, where one shared texture needs a single write.
  // Here the two maps are read through SEPARATE uniforms (uMapOffset / uEmOffset),
  // so a shared texture still needs both driven - and eff cards bind the very same
  // atlas as both baseColor and emissive, which is exactly the case that matters.
  if (diffuse && uvChannel(mat, em, 'EM') !== uvChannel(mat, diffuse, 'MAP')) return null;
  if (uni.value === em.offset) uni.value = em.offset.clone(); // de-alias, as privateOffset does
  return uni.value as THREE.Vector2;
}

/** The diffuse texture a material samples: the standard `.map`, or - under
 *  ChrCel - the ShaderMaterial's aliased `uMap` uniform (whose `.offset` the
 *  shader reads through `uMapOffset`). Mirrors uvScroll's accessor. */
function getDiffuse(mat: THREE.Material): THREE.Texture | null {
  const std = (mat as THREE.MeshStandardMaterial).map;
  if (std) return std;
  const uMap = (mat as THREE.ShaderMaterial).uniforms?.uMap?.value;
  return (uMap as THREE.Texture | undefined) ?? null;
}

export class UniformAnimEffect implements MaterialEffect {
  readonly effectName = EffectName.UniformAnim;
  private entries: Entry[] = [];
  private unhandledIds = new Set<number>();

  // Never selected by `selectShader`; kept only to satisfy the contract.
  apply(mat: THREE.Material): THREE.Material {
    return mat;
  }

  /** Uniform ids present on the loaded model that this effect does not drive yet.
   *  Surfaced for diagnostics so unapplied canonical data stays visible. */
  unhandled(): number[] {
    return [...this.unhandledIds].sort((a, b) => a - b);
  }

  postDispatch(root: THREE.Object3D): void {
    // Keyed by MATERIAL, not by texture: one atlas can back several materials
    // running different curves (see `privateOffset`). A material may still be
    // shared across meshes, which the map dedupes.
    const byMat = new Map<THREE.Material, Entry>();
    const wrapDone = new Set<THREE.Texture>();
    this.unhandledIds.clear();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat) continue;
        const tracks = (mat.userData as { [UNIFORM_TRACKS_KEY]?: UniformTrack[] })[
          UNIFORM_TRACKS_KEY
        ];
        if (!tracks?.length) continue;
        const tex = getDiffuse(mat);
        for (const t of tracks) {
          if (t.uniformId !== OFFSET_SET1 || !tex) {
            this.unhandledIds.add(t.uniformId);
            continue;
          }
          let e = byMat.get(mat);
          if (!e) {
            // Addressing mode. The vertex shader adds OffsetSet1 to UV0 with NO
            // frac and NO clamp, so behaviour outside [0,1] is decided purely by
            // the sampler - per-draw engine state the .asm cannot carry, and glTF's
            // empty sampler defaults to REPEAT on both axes. The extractor now bakes
            // the recovered state, so read it rather than hardcoding: the eff cards
            // are Wrap U + ClampEdge V, and without the V clamp the atlas's opaque
            // bottom row wraps onto its transparent top and fringes the card edge.
            const samp = wrapDone.has(tex) ? null : getDstsAlbedoSampler(mat);
            wrapDone.add(tex);
            if (samp) {
              const mode = (m?: string) =>
                m === 'clamp' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
              const ws = mode(samp.wrap_u);
              const wt = mode(samp.wrap_v);
              if (tex.wrapS !== ws || tex.wrapT !== wt) {
                tex.wrapS = ws;
                tex.wrapT = wt;
                tex.needsUpdate = true; // sampler params only; postDispatch is not per-frame
              }
            }
            const scale = getDstsUniform(mat, 'ScaleSet1U');
            e = {
              offset: privateOffset(mat, tex),
              emOffset: emissiveOffset(mat, tex),
              scaleU: scale?.[0] ?? 1,
              scaleV: scale?.[1] ?? 1,
              flipbook: scale != null,
              u: null,
              v: null,
            };
            byMat.set(mat, e);
          }
          if (t.component === 0) e.u = t;
          else if (t.component === 1) e.v = t;
          else this.unhandledIds.add(t.uniformId);
        }
      }
    });
    this.entries = [...byMat.values()];
  }

  update(_dt: number, deps: EffectDeps): void {
    if (!this.entries.length) return;
    const t = deps.fireClock.value;
    for (const e of this.entries) {
      // No `needsUpdate`: a ShaderMaterial uniform is re-uploaded every frame,
      // and three re-derives the texture matrix on its own (see uvScroll).
      if (e.u) e.offset.x = sampleTrack(e.u, t, e.flipbook) * e.scaleU;
      if (e.v) e.offset.y = -sampleTrack(e.v, t, e.flipbook) * e.scaleV;
      // The emissive samples the same offset texcoord - move it in lockstep, or the
      // card's glow stays put while only its alpha cutout animates.
      if (e.emOffset) e.emOffset.copy(e.offset);
    }
  }
}
