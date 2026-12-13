// body_cel permutation -> active-node-key set, plus the per-feature material.defines, cache-key
// slots, and uniform wiring. A BodyCelFeature is a template node (key + per-stage GLSL + ops) plus
// the three questions the assembler cannot answer: `active(d)` (is this feature in, for this resolved
// permutation), `defines(d)` (its CHR_HAS_* / USE_* / attr defines), and `uniforms(ctx)` (its
// uniform block). apply() derives `d` + a FeatureContext once, then walks the registry to gather
// everything - no per-feature hand-bridge.

import type * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { NodeStage, Op, ShaderNode } from './assemble';
import type { EffectDeps } from '@shaders/materialEffect';
import type { getDstsRenderState } from '@shaders/shaderRegistry';

/** Author a feature stage: `code` is the stage's helper GLSL, `ops` the phased statements the
 *  assembler splices into main. */
export function withOps(ops: readonly Op[], code?: string): NodeStage {
  return { code, ops };
}

// BodyCelDefines - the typed chr-cel permutation. ChrCelEffect.apply derives it from the baked
// material, and the pipeline keys on it: bodyCelActive(d) picks the composer's feature set, and
// each feature derives its own material.defines / cache-key slot / uniforms from it. The tuning
// constants live in chrCel.math.ts, mirrored into core/constants.glsl.
export interface BodyCelDefines {
  /** Claimed mesh is a SkinnedMesh -> activate the three skinning chunks. */
  skinning: boolean;
  /** A baseColor map is bound. */
  hasMap: boolean;
  /** chr_env reflection term active (body materials carrying the `ReflectionStrength` slot -
   *  Dorugamon's gem bucket). Compiles the cube sample + a01m.g mask into the body path. */
  hasEnvReflect: boolean;
  /** UV set the bound baseColor map is indexed by (three's `tex.channel`): 0 = `uv` (TEXCOORD_0,
   *  body skin), 1 = `uv1`, 2 = `uv2`. Eye-overlay face meshes carry the baked composite on
   *  channel 2 (or 1 on 2-UV mask meshes); the plain body diffuse is channel 0. Part of the cache
   *  key - body and face meshes share every other define. */
  mapChannel: 0 | 1 | 2;
  /** An `a01n` normal map (the `Bumpiness` slot, three's `normalMap`) is bound AND the mesh
   *  carries the game's `TANGENT` attribute. Compiles the world-space TBN perturbation. */
  hasNormalMap: boolean;
  /** The diffuse is a baked eye-overlay composite (eyeOverlayBake) whose alpha is overlay
   *  coverage: blend it over the body atlas on UV0. */
  hasEyeOverlayBody: boolean;
  /** The normal map is the baked eye-overlay normal composite: blend it with the body a01n on UV0
   *  by the same coverage. */
  hasEyeOverlayBodyNormal: boolean;
  /** An `a01s` spec atlas (the `BackBufferSampler` slot) is bound AND resolved. Compiles the
   *  inner-glow rim's `a01s.w` mask (asm 777) into the body path. */
  hasSpecMask: boolean;
  /** An `em` emissive atlas (the `LightPixelProj` slot -> three `emissiveMap`) is bound AND emits
   *  (EmissiveSampler strength > 0). Compiles the post-lighting, pre-fog emissive add. */
  hasEmissive: boolean;
  /** A body-decal overlay (`OverlayNormalSampler` color atlas, e.g. Impmon's belly smiley) is
   *  resolved AND the mesh carries TEXCOORD_1. Composited at the decal's UV1 before the tint. */
  hasBodyOverlay: boolean;
  /** Composite the overlay ADDITIVELY instead of lerping it (baked overlay_add). Drives the
   *  `uOverlayLerp` UNIFORM (add and lerp share one compiled program), NOT the cache key. */
  overlayAdd: boolean;
  /** A SECOND overlay layer (the engine's layer 3), composited AFTER layer 2 on the DIFFUSE UV. */
  hasOverlayL3: boolean;
  /** Composite layer 3 additively (baked overlay_l3_add); drives the `uOverlayL3Lerp` uniform. */
  overlayL3Add: boolean;
  /** UV set the emissive (`em`) atlas is indexed by: 0 = `uv`, 1 = `uv1`, 2 = `uv2`. Body emissive
   *  shares the diffuse UV (0); eye-emissive samples a higher set + an expression-row offset. */
  emMapChannel: 0 | 1 | 2;
  /** Flaming-skin body (meramon, birdramon, megidramon, ...). ONE branch: warp the flesh AND
   *  emissive UV by the scrolling flow-noise (the boil), then additively composite the chr_f01
   *  flame wisps. NOT the unlit uv-distort eff-fire boil. */
  hasFlowOverlay: boolean;
  /** The canonical noise-distortion layer (the eff-fire flame-boil): the `chr_f` flame atlas is
   *  warped by a scrolling flow-noise into the diffuse UV. Renders through this ubershader path. */
  hasUvDistort: boolean;
  /** The flame diffuse (albedo + alpha) is modulated by the mesh's per-vertex COLOR stream (fb_02,
   *  `r0.xyzw *= v0.xyzw`). Emits USE_COLOR_ALPHA. The canonical stream is aliased onto `color`. */
  hasVertexColor: boolean;
  /** Degamma the vertex colour before it modulates albedo (chr805). Only with hasVertexColor. */
  hasVertexColorGamma: boolean;
  /** Unlit, emissive-only additive core (fb_03/fb_04): output ONLY the emissive term, skipping
   *  albedo / lighting / toon / the cover-fray dither. Pairs with the baked additive `blend`. */
  hasUnlitEmissive: boolean;
  /** Add the eff-card program's FLAT constant emissive (EmissiveColor.rgb x EmissiveIntensity,
   *  no atlas). */
  hasFlatEmissive: boolean;
  /** Like hasFlatEmissive, but the flat constant is the ONLY colour - albedo is dropped (colour
   *  starts black). The MachGaogamon jet-vent cards / blackshadow eye. */
  hasFlatEmissiveOnly: boolean;
  /** Eff-card composite: run the ordered dither AND output the real alpha for the survivors
   *  (`o0.w = mask * alpha`), rather than discarding into an opaque surface. */
  hasDitherBlend: boolean;
  /** Light the mesh by SH ambient ALONE - unlit albedo plus the ambient term, no toon/rim/fill. */
  hasUnlit: boolean;
  /** Camera-facing billboard (fb_02): rebuild the vertex position on the camera basis at the
   *  attach bone. Requires skinning (the bone world transform rides the skin matrix). */
  hasBillboard: boolean;
  /** The jet-flame program (MachGaogamon e_505/e_515). UNLIT: colour is the emissive gradient
   *  alone; the baseColor map is the flame SHAPE (alpha only), scrolled vertically, then a
   *  reverse-fresnel term feeds the dither-blend screen door. */
  hasFlame: boolean;
  /** Galaxy portal (GraceNovamon): the baseColor starfield is sampled in SCREEN space (NDC + a
   *  slow scroll) instead of on the mesh UV, so the stars stay fixed to the view. */
  hasGalaxyStars: boolean;
  /** Wing scroll overlay (GraceNovamon wing): two additive chr604a04em overlay layers on the base
   *  atlas, each at the mesh UV + its own time-scroll. */
  hasWingScroll: boolean;
  /** Gallantmon (X) sword energy: the base particle sprite scrolls on uv0 by ScrollSpeedSet so the
   *  spark shapes flow along the blade/hilt. */
  hasEffScroll: boolean;
  /** Gallantmon (X) sword energy: the ScratchBorder dissolve mask (on UV1, independently scrolled)
   *  hard-discards where its RED < threshold, carving the spark shape. */
  hasEffMask: boolean;
  /** Gallantmon (X) sword energy: binary Bayer/17 screen-door stipple on the output alpha
   *  (coverage = particle alpha x emissive alpha), not a smooth blend. */
  hasEffScreenDoor: boolean;
  /** This mesh's game program runs an UNGATED alpha test - a hard discard below a baked threshold
   *  (extras.dsts_render.alpha_test), separate from (and back-to-back with) the Bayer screen
   *  door. Drives `uAlphaTest`. */
  hasAlphaTest: boolean;
}

/** The baked render-state payload (extras.dsts_render), read once per apply. */
export type RenderState = ReturnType<typeof getDstsRenderState>;

/** The per-apply context a feature reads to build its uniform block. Shared derived values the
 *  defines derivation also used (the DSTS fire emissive tint/strength) are precomputed here; the
 *  rest each feature derives from `mat` / `deps` itself, so a feature still names itself once. */
export interface FeatureContext {
  mat: THREE.Material;
  mesh: THREE.Mesh;
  deps: EffectDeps;
  d: BodyCelDefines;
  ov: RenderState;
  /** DSTS fire emissive tint (EmissiveIntensity rgb) / strength (EmissiveSampler), or null when
   *  this mesh is not one of the fire/flat/flame roles that source emissive from the uniforms. */
  fireEmTint: number[] | null;
  fireEmStrength: number | null;
}

/** A feature's LOAD-TIME input: pull the orphaned atlas(es) the feature's GLSL will read and stash
 *  the payload on `material.userData[stashKey]` for the feature's `uniforms()` to consume. Declared
 *  here so a feature owns its load-time inputs in ONE place; the generic `resolveFeatureTextures`
 *  harness (resolveFeatures.ts) runs every feature's descriptor over the loaded glb. The `gate` is
 *  a predicate on BAKED facts alone (it runs before any texture pull), which preserves what the
 *  retired `wantsFeature` grant answered. */
export interface FeatureResolve {
  /** Load-time predicate on the material's BAKED declaration - only materials it accepts are
   *  pulled. Mirrors the feature's `active(d)` grant, but read from the raw material at load. */
  gate(mat: THREE.Material): boolean;
  /** When set, the material is skipped unless a mesh using it carries a TEXCOORD_1 (three's
   *  `uv1`/`uv2`) - the overlay/flow layers need that UV to place the layer. */
  needsUv1?: boolean;
  /** The `material.userData` key the feature's accessor reads the stashed payload from. */
  stashKey: string;
  /** The bespoke slot-pull: read the feature's orphaned slots off `mat`/`gltf` and build its
   *  payload, or return `null` to leave the material unresolved. Run inside the harness's try/catch. */
  pull(mat: THREE.Material, gltf: GLTF): Promise<unknown | null>;
}

/** A body_cel feature: a template node (key + per-stage GLSL + ops) + its activation / defines /
 *  uniforms / load-time inputs. */
export interface BodyCelFeature extends ShaderNode {
  active(d: BodyCelDefines): boolean;
  /** material.defines this feature contributes when active (CHR_HAS_* / USE_* / attr defines). */
  defines?(d: BodyCelDefines): Record<string, string>;
  /** The uniform block this feature contributes when active. */
  uniforms?(ctx: FeatureContext): Record<string, THREE.IUniform>;
  /** This feature's load-time input descriptor (pull an orphaned atlas + stash it). Optional -
   *  most features read only the baked material + standard glTF channels. */
  resolve?: FeatureResolve;
}

// Colour-mode selection (the fragment H5 three-way). modeBlack wins over modeAlbedo over the
// lit default - the exact priority the former assembler's if/elif/else encoded. The lit-only
// post-colour features (env reflect) gate on litPath so they never fold into a
// black/albedo colour.
export const modeBlack = (d: BodyCelDefines): boolean =>
  d.hasUnlitEmissive || d.hasFlatEmissiveOnly || d.hasFlame;
export const modeAlbedo = (d: BodyCelDefines): boolean =>
  !modeBlack(d) && (d.hasUvDistort || d.hasUnlit);
export const litPath = (d: BodyCelDefines): boolean => !modeBlack(d) && !modeAlbedo(d);

/** The set of active feature keys for a permutation, used to drive `assemble(BODY_CEL_TEMPLATE, ...)`. */
export function bodyCelActive(features: readonly BodyCelFeature[], d: BodyCelDefines): Set<string> {
  return new Set(features.filter((f) => f.active(d)).map((f) => f.key));
}

/** The merged material.defines for a permutation (union of the active features' contributions). */
export function bodyCelMatDefines(
  features: readonly BodyCelFeature[],
  d: BodyCelDefines,
): Record<string, string> {
  const def: Record<string, string> = {};
  for (const f of features) if (f.active(d)) Object.assign(def, f.defines?.(d) ?? {});
  return def;
}

/** The program cache key: the active-feature keys (registry order) + the routed UV channels,
 *  which together fully determine the composed source + defines, so distinct programs never
 *  collide and identical ones share. Replaces the old positional chrCelCacheKey. */
export function bodyCelCacheKey(features: readonly BodyCelFeature[], d: BodyCelDefines): string {
  const keys = features.filter((f) => f.active(d)).map((f) => f.key);
  return `bodycel:${keys.join(',')}:m${d.hasMap ? d.mapChannel : '_'}:e${
    d.hasEmissive ? d.emMapChannel : '_'
  }`;
}
