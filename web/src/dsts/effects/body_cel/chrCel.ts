// ChrCelEffect - the ported chr cel/eye lighting model.
//
// This is the faithful GLSL transcription of the chr ubershader packaged as one
// MaterialEffect. The transcription source (../dsts-extractor/bin/shader-disasm/0x4f3a34d9_*_fp.asm; cb0 map in
// ../dsts-extractor/notes/chr_ubershader_cb0_audit.md) is the alpha-tested
// eye/face SIBLING (recipe body_id be7b54ee8ab1). The roster-wide shader census
// found this is one of (at least) two sibling programs: ChrCel is the catch-all
// for BOTH, including the dominant OPAQUE body (body_id fcbd6588e974 - 22.7% of
// all materials: MRT G-buffer, cubemap reflection, TBN normal-map, no iris
// composite). The siblings' raw cb0 tails diverge (~+2), but this effect wires by
// NAMED uniforms/slots (getDstsUniform/getDstsTextureSlot), which is insulated
// from that shift - so one shader serves both.
// The real shader FUSES iris/lighting/inner-glow/matcap/cover-fray into one BxDF, so this is ONE
// lighting model that OWNS its glow + eye-shine + cape dither - not a cel
// material plus competing feature effects. That fusion is the direct fix for the
// whole class of seam regressions (an inner-glow / cover effect "claiming" a
// mesh and yanking it out of cel shading).
//
// Dispatch: `selectShader` returns ChrCel as the roster-wide toon catch-all -
// every body / cape / gem mesh that no distinct game shader
// (fire/transparency/lash/eye-shine) owns, under the chr-cel shading mode. There
// is no competition; one mesh -> one shader. The separate eye_L/eye_R shine
// hemispheres (the matcap `InnerGrowAValue` meshes) are their own effect now -
// see EyeShineEffect (effects/eyeShine.ts), dispatched ahead of this catch-all.
//
// Inputs (3 sources, never the game's runtime state):
//   1. material params  - getDstsUniform (DiffuseAlpha, InnerGrowA*, InnerGrowB*)
//   2. lighting rig     - deps.lightingRig (SH, dirs, fog), viewer-owned
//   3. baked globals    - captured-once defaults (BAKED below); a future
//      data/captures/chr_ubershader_cb0.json refines them.

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import {
  getDstsUniform,
  getDstsBillboard,
  getDstsExtras,
  getDstsRenderState,
  isUvDistortMaterial,
} from '@shaders/shaderRegistry';
import { type BodyCelDefines } from '@shaders/effects/body_cel/pipeline.defines';
import { assemble } from '@shaders/effects/body_cel/assemble';
import { BODY_CEL_TEMPLATE } from '@shaders/effects/body_cel/template';
import { BODY_CEL_FEATURES } from '@shaders/effects/body_cel/pipeline';
import {
  bodyCelActive,
  bodyCelMatDefines,
  bodyCelCacheKey,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { setDeclaredState } from '@shaders/renderstate/renderState';
import { getEyeOverlayBody } from '@shaders/textures/eyeOverlayBake';
import type { RenderState } from '@shaders/renderstate/types';

/** Render side for a chr-cel material: the material's own glTF side (set by
 *  GLTFLoader from the canonical `doubleSided` flag) or `FrontSide`. */
function resolveSide(mat: THREE.Material): THREE.Side {
  return (mat as { side?: THREE.Side }).side ?? THREE.FrontSide;
}

// Baked-global defaults (cb0 indices that are neither material nor lighting).
// Confirmed against a RenderDoc capture of frame7188 (scripts/dump-chr-cb0.py;
// see the audit's "Capture results" + "BAKED" bucket). The capture validated the
// v1 model: the glow-source path (cb0[1049].x / cb0[1053] tint) and the eye-clip
// block (cb0[1055-1060]) are dormant, so neither is wired here.
//   - ditherScale: REMOVED. It read cb0[1019], which the ubershader RDEF names
//     PhantomGrowValue2 - the dither multiplies by cb0[1017] (ScreenSize), two
//     registers earlier, and there is no scale uniform at all. The stray [2,1]
//     doubled the screen-door's X step so only 2 of its 4 columns were ever
//     sampled, turning the 4x4 grid into vertical scanlines. It stayed hidden
//     because opaque meshes never cross the threshold; the translucent eff cards
//     (DiffuseColor.a 0.3) are the first meshes to show it.
//   - glowBlend: cb0[1049].y read 0 in the captured frame (inner-glow dormant at
//     rest on normal chrs). v1 also gates the fresnel rim off entirely
//     (INNER_GLOW_SCALE=0), so uGlowBlend is currently inert; pinned to the
//     captured 0 so it stays faithful when the rim is re-enabled (v1.5) rather
//     than silently adding a glow blend the game wasn't applying.
const BAKED = {
  glowBlend: 0.0, // cb0[1049].y - captured value (inner-glow dormant at rest)
};

const DEFAULT_DIFFUSE_ALPHA = [1, 1, 1, 1];

// Render-order for the additive fire cores (fb_03/fb_04), so they composite on TOP
// of the alpha fire instead of under it. FireCompositeEffect draws its soft-body /
// glow sibling layers at the owner's renderOrder + 1 / + 2 (owners default to 0), so
// any value past 2 puts the cores last among the fire stack - matching the game's
// draw order (cores are the final fire draws). See the CHR_HAS_UNLIT_EMISSIVE block.
const FIRE_ADDITIVE_CORE_RENDER_ORDER = 3;

const DEFAULT_INNER_GROW_A_COLOR = [1, 1, 1];
const DEFAULT_INNER_GROW_A_BASE = [40, 10, 1];
const DEFAULT_INNER_GROW_B_COLOR = [0.2, 0.2, 0.2];

/** Expand a 1-, 3-, or 4-float stamped uniform tuple to a fixed-length vec.
 *  `padWith` fills missing trailing lanes: broadcast the last element (default,
 *  e.g. a scalar [0.2]->gray) or pad with a literal. See
 *  project_dsts_uniform_names. */
function vecN(
  tuple: number[] | null,
  n: number,
  fallback: number[],
  padWith: 'broadcast' | number = 'broadcast',
): number[] {
  const src = tuple && tuple.length ? tuple : fallback;
  if (src.length >= n) return src.slice(0, n);
  const fill = padWith === 'broadcast' ? src[src.length - 1] : padWith;
  const out = new Array(n).fill(fill);
  for (let i = 0; i < src.length; i++) out[i] = src[i];
  return out;
}

function maybeMap(mat: THREE.Material): THREE.Texture | null {
  return (mat as { map?: THREE.Texture | null }).map ?? null;
}

/** Clamp a three texture `channel` to the UV set ChrCel addresses in GLSL.
 *  chr meshes index at most UV3 (channel 2); anything else falls back to the
 *  TEXCOORD_0 body UV (channel 0). */
function toUvChannel(channel: number): 0 | 1 | 2 {
  return channel === 2 ? 2 : channel === 1 ? 1 : 0;
}

export class ChrCelEffect implements MaterialEffect {
  readonly effectName = EffectName.ChrCel;

  // Selected by `selectShader` as the roster-wide toon catch-all: every body /
  // cape / gem mesh that no distinct game shader (fire/transparency/lash/
  // eye-shine) owns lands here under chr-cel mode. The cape's cover-fray
  // (diffuse-alpha Bayer dither) is fused into the fragment.
  apply(mat: THREE.Material, mesh: THREE.Mesh, deps: EffectDeps): THREE.Material {
    const skinning = (mesh as THREE.SkinnedMesh).isSkinnedMesh === true;
    const tex = maybeMap(mat);

    // The catalog's `compose` stage - the declared per-mesh feature flags for the
    // chr-cel BxDF (alphaBlend, envReflect). Read once, consumed below.
    // The per-material appearance/value overrides + behavior modules, now baked
    // (extras.dsts_render), relocated from catalog.ts. The viewer holds none of these.
    const ov = getDstsRenderState(mat);
    const bakedModules = ov?.shader_behavior ?? [];
    const hasModule = (m: string): boolean => bakedModules.includes(m);

    // Diffuse atlas presence. baked `white_albedo` forces it off: some materials ship
    // with EMPTY texture_slots, so the extractor bakes the 32x32 magenta missing.png
    // placeholder as their diffuse - dropping it lets the shader's no-map white path run
    // (`tex = vec4(1.0)`), so `base = uDiffuseAlpha * white` = the material's real tint
    // (parallelmon core03 0x3483f50d: DiffuseAlpha [0.153,0,0.267] = the purple eye sphere,
    // rendered lit instead of magenta). No new shader define - reuses the CHR_HAS_MAP #else.
    const hasMap = !!tex && ov?.white_albedo !== true;

    // Normal map (the `Bumpiness` slot, GLTFLoader -> material.normalMap). Only
    // compile the TBN perturbation when the mesh ALSO carries the game's authored
    // TANGENT attribute - eye/outline meshes have neither, eye-overlay meshes have
    // tangents but no normal map. The `a01n` map shares the body's TEXCOORD_0.
    const normalMap = (mat as { normalMap?: THREE.Texture | null }).normalMap ?? null;
    const hasTangent = mesh.geometry.getAttribute('tangent') != null;

    // Noise-distortion (fire flame-boil) overlay: fire churn meshes bind the
    // flow-noise (chr_fNNn) on the Bumpiness slot (-> normalMap) + carry
    // ScrollSpeedSet2U. That noise is NOT a body normal map - it drives the
    // diffuse-UV distortion instead, so it takes the normalMap off the
    // body-normal path. See CHR_HAS_UV_DISTORT / isUvDistortMaterial.
    const hasUvDistort = isUvDistortMaterial(mat);

    const hasNormalMap = !!normalMap && hasTangent && !hasUvDistort;

    // Apollomon head-fireball layers (compose flags declared by the catalog; see
    // notes/fb01-fireball-recipe.md). fb_02 modulates its flame diffuse by the
    // per-vertex COLOR_0 stream - gate on the mesh actually carrying `color`
    // (three's name for glTF COLOR_0). fb_03/fb_04 are the unlit emissive-only
    // additive cores (a distinct simpler program the ubershader would over-light).
    // The CANONICAL `.geom` vertex colour rides `COLOR_1` (GLTFLoader maps only
    // COLOR_0 to `color`, so three names this one `color_1`), because
    // COLOR_0 is deliberately constant white on non-matcap meshes. Alias it onto `color` so the
    // CHR_HAS_VERTEX_COLOR multiply sees real data instead of a white no-op; three
    // declares `attribute vec4 color` from USE_COLOR_ALPHA either way. Idempotent -
    // applyAll re-runs on every settings change.
    if (hasModule('vertex_color')) {
      const canonical = mesh.geometry.getAttribute('color_1');
      if (canonical && mesh.geometry.getAttribute('color') !== canonical) {
        mesh.geometry.setAttribute('color', canonical);
      }
    }
    const hasUnlitEmissive = hasModule('unlit_emissive');
    // eff-card flat emissive: a constant add, no atlas.
    const hasFlatEmissive = hasModule('flat_emissive');
    // MachGaogamon jet vents: the flat emissive is the ONLY color - albedo (the
    // baked magenta missing-texture placeholder) is dropped.
    const hasFlatEmissiveOnly = hasModule('flat_emissive_only');
    // Eff cards: run the dither AND blend the survivors at their real alpha, which
    // is one effect in the game fp (o0.w = mask * alpha). Drives uAlphaBlend too,
    // since that is what mixes the real alpha into the output.
    const ditherBlend = hasModule('dither_blend');
    // Eff cards are SH-ambient-only: no toon direct, no rim, no fill.
    // Skips the whole lit body path in the fragment shader.
    // MachGaogamon jet flames (e_505/e_515): unlit gradient colour + a scrolling
    // mask-alpha flame shape with a reverse-fresnel falloff.
    const hasFlame = hasModule('flame');
    // Camera-facing billboard (fb_02): canonical vertex behavior the extractor bakes
    // as dsts_render.billboard.bone (the attach-bone index). BillboardEffect resolves
    // that bone and feeds its world transform via the uBillboard* uniforms; the shader
    // still skins (USE_SKINNING) but overrides the position, so it only applies to a
    // SkinnedMesh (fb_02 always is).
    const bakedBillboard = getDstsBillboard(mat);
    // PoC (parallelmon core02, 0x4384c59b): the mesh IS a SkinnedMesh (rigidly attached
    // to one eye bone) but ships WITHOUT a baked `dsts_render.billboard.bone`. Let a
    // recipe's `compose.billboard` drive the same skinned billboard path by resolving
    // the attach bone straight from the skin - every vertex weights the joint at
    // skinIndex.x, so bone 0's index is the rigid attach bone. TODO: bake the descriptor
    // in the extractor (like fb_02) once the look is signed off, then drop this branch.
    let billboard = bakedBillboard;
    if (billboard == null && hasModule('billboard') && skinning) {
      const si = mesh.geometry.getAttribute('skinIndex');
      if (si) billboard = { bone: si.getX(0) };
    }
    const hasBillboard = billboard != null && skinning;
    if (hasBillboard && bakedBillboard == null && billboard) {
      // No baked descriptor: hand BillboardEffect the viewer-resolved attach bone.
      (mesh.userData as { billboardBone?: number }).billboardBone = billboard.bone;
    }
    // Bloom self-proxy (GraceNovamon ef_505/506/507 energy cards): mark the mesh so the
    // bloom pass self-renders this material's HDR output (blue-HDR -> emergent white),
    // like the fire-glow / flat-emissive cards. Set on the mesh (bloom.ts reads userData,
    // as with fireGlow); NOT a shader define, so no ChrCel drift-guard entry.
    (mesh.userData as { bloomSelfProxy?: boolean }).bloomSelfProxy = ov?.bloom_self_proxy === true;

    // Translucent inner-glow meshes with no `InnerGrowAColor` scalar = the reduced
    // energy-orb ubershader variants (that scalar - really `LocalIntensity`, see the
    // rim-color block below - is absent exactly on the reduced fp; it is used here
    // purely as a structural discriminator, never as a color. Drawn translucent - e.g.
    // parallelmon's `core01` 0xda8d9421, DiffuseAlpha.w=0.4). Their reduced fp NEVER
    // samples the a01s atlas for the rim (verified in 0xda8d9421_*_fp.asm: no `t6`
    // mesh-UV sample, unlike the body's asm 88), so the game leaves their rim
    // UNMASKED. Scoped to translucent so OPAQUE B-color bodies that DO spec-mask (e.g.
    // aegiochusmon chr184 0xbbabb0da, whose fp keeps the t6 rim sample) are untouched.

    // a01s spec-atlas alpha mask for the inner-glow rim (asm 777). Orphaned from
    // the standard glTF channels, so the viewer resolves it once per model and
    // hands it in via deps.chrSpecMask. Gate on the shared atlas being present AND
    // this material actually declaring the BackBufferSampler slot - the atlas is
    // shared per model, but only materials that bind it should mask their rim by it
    // (e.g. the Lucemon-SM ball has no slot, so the game's ball shader leaves its rim
    // unmasked; applying the body's a01s would wrongly dim it). ALSO exclude the
    // translucent energy-orb variants: they DECLARE the slot but their reduced fp never
    // samples it for the rim, so masking by its (often ~0) alpha wrongly kills the glow
    // (parallelmon core01's pink rim measured to zero pixels before this).

    // Emissive (the `LightPixelProj` em atlas -> GLTFLoader `emissiveMap`, with
    // `emissive` tint + `emissiveIntensity` strength set by applyEmissiveComposer).
    // Faithful term recovered from the alphamon gem capture (notes/chr-cel-
    // emissive-re.md): color += em x tint x strength, post-lighting / pre-fog.
    // Skip authored-but-off (strength 0), matching the game and the bloom check.
    // The em atlas is sampled on its OWN UV channel (emMapChannel -> vEmUv): body
    // emissive shares the diffuse UV (channel 0); eye-emissive samples UV2
    // (channel 1) + the EyeOverlayScrollEffect expression offset (ancientwisemon
    // p01 RE: em = TEXCOORD5 <- UV2+offset, distinct from the diffuse's TEXCOORD4).
    const emissiveMap = (mat as { emissiveMap?: THREE.Texture | null }).emissiveMap ?? null;
    const emissive = (mat as { emissive?: THREE.Color }).emissive ?? null;
    const emissiveIntensity = (mat as { emissiveIntensity?: number }).emissiveIntensity ?? 0;
    const diffuseChannel = hasMap ? toUvChannel(tex!.channel) : 0;
    const hasEmissive = !!emissiveMap && !!emissive && emissiveIntensity > 0;
    const emMapChannel = hasEmissive ? toUvChannel(emissiveMap!.channel) : 0;

    // Fire emissive term (Layers B/A of the composite) sources the DSTS uniforms,
    // NOT the glTF emissive: the exporter leaves fire meshes' glTF emissiveFactor
    // neutral ([1,1,1] x 1); the real per-model hue (EmissiveIntensity rgb) +
    // strength (EmissiveSampler scalar) live only in the shader uniforms, and the
    // game's fire fp combines them as `em x EmissiveIntensity x EmissiveSampler`
    // (RenderDoc SPIR-V, notes/fire-effects.md). The glow sibling
    // (Layer C) reads the same DSTS values off this material's userData.
    // The DSTS fire emissive tint/strength used by the emissive / flame / flat / fire features'
    // uniforms (see the feature index.ts files): the exporter leaves fire meshes' glTF emissive
    // neutral, so the real per-model hue (EmissiveIntensity rgb) + strength (EmissiveSampler
    // scalar) live only in the uniforms. Derived once here and handed to the features via the
    // FeatureContext.
    const dstsEmissive =
      hasUvDistort || hasUnlitEmissive || hasFlatEmissive || hasFlatEmissiveOnly || hasFlame;
    const fireEmTint = dstsEmissive
      ? vecN(getDstsUniform(mat, 'EmissiveIntensity'), 3, [1, 1, 1])
      : null;
    const fireEmStrength = dstsEmissive ? (getDstsUniform(mat, 'EmissiveSampler')?.[0] ?? 1) : null;

    const shaderHash = getDstsExtras(mat)?.shader_hash;

    // `CoverSampler` = the cover/dissolve branch's discard THRESHOLD. Also the only
    // per-material cutoff scalar the payload carries, so it doubles as the alpha-test
    // reference below, and still scopes the smooth-blend heuristic further down.
    const hasCover = getDstsUniform(mat, 'CoverSampler') != null;

    // Does this mesh's game program actually implement the Bayer screen door? That is
    // a static property of the shader (does its fp run the 4x4 Bayer/17 discard),
    // recovered from the DXBC disassembly and BAKED per material by the extractor as
    // `extras.dsts_render.screen_door`. The extractor reads it off the by-hash corpus,
    // falls back to the finer by-stem corpus, and applies a per-hash runtime override
    // (chronomon dm/hm carry the Bayer constants but their BOUND program has no OpKill,
    // so it bakes screen_door:false) - so the viewer holds no hash tables of its own.
    //
    // Scoping the dither by `hasCover` (a CoverSampler threshold value) instead of the
    // program fact was wrong in BOTH directions, which is why the fact is authoritative:
    //   - carries CoverSampler, program has NO dither -> falsely stippled (e.g.
    //     skullseadramon's translucent `fin`, DiffuseAlpha.w = 0.65).
    //   - no CoverSampler, program DOES dither -> screen door off, so the card renders
    //     opaque and its transparent texels read as solid black (slayerdramon `eff_swe`).
    //
    // `hasCover` remains ONLY the fallback for the handful of programs whose colour pass
    // is absent from BOTH disassembly corpora (baked screen_door absent) - the old
    // cover-scoped behaviour, preserved for exactly those unresolved materials.
    const renderState = getDstsRenderState(mat);
    const bakedScreenDoor = renderState?.screen_door;
    const programDithers =
      shaderHash != null && (bakedScreenDoor != null ? bakedScreenDoor : hasCover);

    // Does this mesh's game program run the ungated alpha test? Also a static shader
    // property, baked per material as `extras.dsts_render.alpha_test` (a program with
    // no top-level discard, incl. any not yet disassembled, is simply false - so the
    // absent case is false, the same as the old "not in the set" default).
    const bakedAlphaTest = renderState?.alpha_test;
    const programAlphaTests = bakedAlphaTest ?? false;

    // Cut out the transparent texels of any cover surface whose program does not screen
    // door them away. Two populations, and the second is a DECISION, not a recovered
    // fact:
    //
    //  - `programAlphaTests`: the program provably runs the hard cut. Recovered from the
    //    disassembly. Includes the 56 programs that ALSO dither - they do both, back to
    //    back on the same alpha, so this is not an either/or with `programDithers`.
    //  - `!programDithers`: a cover material whose program has NEITHER mechanism (26
    //    roster-wide, e.g. jesmon-x's cape, bancholillymon's cloth). The engine resolves
    //    those purely through per-draw blend state - RenderDoc confirms SrcAlpha /
    //    InvSrcAlpha on jesmon's cape - which we cannot read off the shader. We choose to
    //    cut them instead: their atlases are effectively binary, so a cutout is visually
    //    identical, and it gives depth behaviour a blend cannot (a discarded texel writes
    //    no depth, so kept texels stay opaque and sort correctly in any draw order).
    //    Revisit with a capture if a genuinely soft-edged one turns up.
    //
    // Either way the material must carry a threshold: the asm reads its cutoff from a
    // constant register, and `CoverSampler` is the only cutoff the payload gives us. No
    // threshold -> no cut, rather than a guessed one.
    const hasAlphaTest = hasCover && (programAlphaTests || !programDithers);

    // The module feature set is BAKED per material (extras.dsts_render.shader_behavior);
    // each snake_case module maps 1:1 to a CHR_HAS_* define. The payload-derived flags
    // (map/normal/emissive presence + UV channels, skinning) and hasBillboard/hasAlphaTest
    // (their own baked facts) are computed above and stay. A material with no baked module
    // set (a foreign / pre-bake glb) simply renders as a plain body - no inference.

    // The body atlases a baked eye-overlay composite blends over (null on every other material).
    const eyeOverlayBody = getEyeOverlayBody(mat);

    const defines: BodyCelDefines = {
      skinning,
      hasMap,
      hasEnvReflect: hasModule('env_reflect'),
      hasNormalMap,
      hasEyeOverlayBody: eyeOverlayBody !== null,
      hasEyeOverlayBodyNormal: eyeOverlayBody?.normalMap != null,
      hasSpecMask: hasModule('spec_mask'),
      // UV set the diffuse map is indexed by - read from the live texture, not
      // assumed. eyeOverlayBake tags its composite CanvasTexture with the
      // channel the asm samples it on (UV3 == channel 2 for iris faces); the
      // plain body diffuse stays channel 0.
      mapChannel: diffuseChannel,
      hasEmissive,
      emMapChannel,
      hasBodyOverlay: hasModule('body_overlay'),
      overlayAdd: hasModule('overlay_add'),
      hasOverlayL3: hasModule('overlay_l3'),
      overlayL3Add: hasModule('overlay_l3_add'),
      hasFlowOverlay: hasModule('flow_overlay'),
      hasUvDistort: hasModule('uv_distort'),
      hasVertexColor: hasModule('vertex_color'),
      hasVertexColorGamma: hasModule('vertex_color_gamma'),
      hasUnlitEmissive: hasModule('unlit_emissive'),
      hasFlatEmissive: hasModule('flat_emissive'),
      hasFlatEmissiveOnly: hasModule('flat_emissive_only'),
      hasDitherBlend: hasModule('dither_blend'),
      hasUnlit: hasModule('unlit'),
      hasBillboard,
      hasFlame: hasModule('flame'),
      hasGalaxyStars: hasModule('galaxy_stars'),
      hasWingScroll: hasModule('wing_scroll'),
      hasEffScroll: hasModule('eff_scroll'),
      hasEffMask: hasModule('eff_mask'),
      hasEffScreenDoor: hasModule('eff_screen_door'),
      hasAlphaTest,
    };

    const rig = deps.lightingRig;
    const sh = rig?.shCoeffs ?? new Float32Array(27);
    const lightDirs = rig?.lightDirs ?? new Float32Array(12);
    const lightColors = rig?.lightColors ?? new Float32Array(12);

    // The diffuse tint/alpha - normally the material's DiffuseAlpha uniform, but a recipe
    // may override it (compose.diffuseColor) where the baked value is a static-vs-runtime
    // mismatch (Gallantmon X white cores bake [0,0,0,1] but render white at runtime).
    const diffuseAlpha = ov?.diffuse_color
      ? [...ov.diffuse_color]
      : vecN(getDstsUniform(mat, 'DiffuseAlpha'), 4, DEFAULT_DIFFUSE_ALPHA);
    // Curve-A rim color = the stamped `InnerGrowBColor` tuple, ALWAYS. Despite the
    // name, that is the value the engine loads into the rim-color register the fp
    // multiplies the curve-A fresnel by (asm 776 `mul r2.xyz, r0.x, cb0[1046].xyzx`).
    // Capture-confirmed on the bacchusmon chr179 body (f7188 eid 421/506): the two
    // adjacent registers read [0.2,0.2,0.2] then [20,7,1], matching that material's
    // stamped InnerGrowBColor then InnerGrowABase in the same order the asm consumes
    // them (color register, then the [exp, scale, mode] curve at cb0[1047]).
    //
    // The similarly-named `InnerGrowAColor` is NOT a color and is not read here: it
    // is a 1-float uniform roster-wide (2373 of 2441 stamped instances are the same
    // constant 1.2), and no 3-float value of it exists in any glb. Broadcasting that
    // scalar to RGB was painting a spurious white 1.2x rim over nearly every body in
    // the game - mekanorimon's cables/dome, the white spot on Guilmon's head. Its
    // true name is `LocalIntensity`: ../dsts-extractor/notes/uniform_name_audit.md
    // value-matched the shader RDEFs across 13 captures and found the InnerGrow
    // cluster's exported names shifted one slot (id 150, exported `InnerGrowBColor`,
    // is the real `InnerGrowAColor`).
    //
    // A mesh with no stamped tuple has no rim: the engine leaves the register at zero
    // (capture-confirmed on the meramon flaming-skin body, whose cb0 rim color and
    // fresnel curve all read [0,0,0]). Gate on presence rather than defaulting.
    const innerGrowBUniform = getDstsUniform(mat, 'InnerGrowBColor');
    const hasInnerGlow = innerGrowBUniform != null;
    // `compose.rimGain` pushes the rim colour into HDR so the bloom pass amplifies it
    // (parallelmon core01's glassy pink silhouette). 1 = unchanged.
    const rimGain = typeof ov?.viewer_hints?.rim_gain === 'number' ? ov.viewer_hints.rim_gain : 1;
    const innerGrowAColor = (
      hasInnerGlow ? vecN(innerGrowBUniform, 3, DEFAULT_INNER_GROW_A_COLOR) : [0, 0, 0]
    ).map((c) => c * rimGain);
    const innerGrowABase = vecN(
      getDstsUniform(mat, 'InnerGrowABase'),
      3,
      DEFAULT_INNER_GROW_A_BASE,
    );
    // Curve-B params. Inert plumbing: the fragment declares `uInnerGrowBColor` and
    // defines `innerGrowB()` but calls neither, and the curve-B register read [0,0,0]
    // on every captured body - so this feeds nothing. Do NOT read a meaning into the
    // value it carries; the tuple above is the curve-A COLOR, not curve-B params.
    const innerGrowBColor = hasInnerGlow
      ? vecN(innerGrowBUniform, 3, DEFAULT_INNER_GROW_B_COLOR)
      : [0, 0, 0];

    // Ubershader BLEND surfaces (visor/wing/glass): the catalog's `compose.alphaBlend`
    // flag (baked `dsts_render.alpha_mode:'BLEND'`), OR - for models exported before
    // the render-state bake - a mesh whose program has no screen door and whose
    // whole-mesh `DiffuseAlpha.w < 1` is authored translucent (the game draws it
    // BLEND, outputting that smooth alpha; e.g. sharkmon's head dome at 0.4). Output
    // the per-pixel diffuse alpha. Eyes take no compose features.
    //
    // Keyed on `programDithers`, not `hasCover`: "cannot screen-door AND is authored
    // translucent" is the actual condition for smooth blending, where no-CoverSampler
    // was only a proxy for it. The two differ on exactly 2 materials roster-wide -
    // skullseadramon's `fin` and its boss variant, which stamp CoverSampler but have
    // no dither in their program, and whose fp writes a real per-pixel o0.w. Without
    // this they would render fully opaque instead of translucent.
    const autoBlend = !programDithers && diffuseAlpha[3] < 0.999;
    // The baked `opaque` flag forces the mesh opaque (energy shell/core that must OBSCURE the
    // geometry behind it), overriding both the explicit alphaBlend flag and the auto-blend
    // heuristic - otherwise its authored DiffuseAlpha.w < 1 would render it see-through.
    // The flat-card presets decide this outright (the baked `card` preset): an
    // opaque-card renders its cutout survivors in the opaque queue, a translucent-card
    // blends them. Both override the auto-blend heuristic, which is guessing from
    // DiffuseAlpha.w at exactly the meshes the presets are assigned by hand.
    const alphaBlend =
      ov?.card === 'opaque' || ov?.opaque === true
        ? false
        : ov?.card === 'translucent' || ov?.alpha_mode === 'BLEND' || autoBlend;

    const uniforms: Record<string, THREE.IUniform> = {
      uAlphaBlend: { value: alphaBlend || ditherBlend ? 1 : 0 },
      uHasCover: { value: hasCover ? 1 : 0 },
      uAlphaTest: { value: hasAlphaTest ? (getDstsUniform(mat, 'CoverSampler')![0] ?? 0) : 0 },
      uProgramDithers: { value: programDithers ? 1 : 0 },
      uDitherCoverage: deps.ditherCoverage,
      uDiffuseAlpha: { value: new THREE.Vector4().fromArray(diffuseAlpha) },
      uInnerGrowAColor: { value: new THREE.Vector3().fromArray(innerGrowAColor) },
      uInnerGrowABase: { value: new THREE.Vector3().fromArray(innerGrowABase) },
      uInnerGrowBColor: { value: new THREE.Vector3().fromArray(innerGrowBColor) },
      uSH: { value: sh },
      uShScale: { value: rig?.shScale ?? 1 },
      uFill: { value: new THREE.Vector3().fromArray(Array.from(rig?.fillColor ?? [0, 0, 0])) },
      uLightDirs: { value: lightDirs },
      uLightColors: { value: lightColors },
      uNumLights: { value: rig?.numLights ?? 0 },
      uFogColor: { value: new THREE.Vector3().fromArray(Array.from(rig?.fogColor ?? [0, 0, 0])) },
      uFogAmount: { value: rig?.fogAmount ?? 0 },
      uGlowBlend: { value: BAKED.glowBlend },
      // Inner-glow rim toggle (the editor Glow-rim switch; off = 0, on = the
      // asm-faithful full rim = 1). Seeded from the current deps value so a
      // re-dispatch (shading/lighting switch) keeps the user's setting;
      // viewer.setGlowRimEnabled flips the live uniform in place, no rebuild.
      uGlowRimScale: { value: deps.glowRimEnabled ? 1 : 0 },
    };
    // Per-model toon ramps, baked into the glb and resolved into deps before the first applyAll
    // (viewer.ts): the key ramp for light 0, the cool fill ramp for lights >=1. Base + ungated;
    // null only for a glb with no baked CLUTs (three binds its empty-texture default + warns).
    uniforms.uCLUT = { value: deps.celClut?.key ?? null };
    uniforms.uCLUTFill = { value: deps.celClut?.fill ?? null };

    // Gather each active feature's uniform block. The feature owns its own derivation from
    // mat / mesh / deps; the shared DSTS fire-emissive values ride the FeatureContext so the
    // dstsEmissive combination is derived once (above). This replaces the old per-feature
    // `if (defines.hasX) { uniforms... }` hand-bridge.
    const ctx: FeatureContext = { mat, mesh, deps, d: defines, ov, fireEmTint, fireEmStrength };
    for (const f of BODY_CEL_FEATURES) {
      if (f.active(defines) && f.uniforms) Object.assign(uniforms, f.uniforms(ctx));
    }
    // three ShaderMaterial.defines: the CHR_HAS_* / USE_* / attr defines, gathered from the
    // active features (replacing the monolithic chrCelMatDefines). Not read by the composed GLSL
    // (no #ifdef); they cache each permutation's program + declare three's own attributes.
    const matDefines = bodyCelMatDefines(BODY_CEL_FEATURES, defines);

    // Body materials opt into three's shadow machinery so self-shadowing lands
    // in the SHADOW_FACTOR seam (roadmap #3): lights:true + UniformsLib.lights
    // (shadow map sampler, shadow matrices, the directionalLightShadows struct)
    // lets three auto-populate + update the shadow uniforms and recompile on
    // shadow-state changes. UniformsUtils.merge CLONES - including textures (a
    // fresh id, breaking the live-aliased uMap/offset/repeat) - so merge only
    // the lights lib, then overlay OUR uniform objects by reference. The fused
    // lighting math ignores three's injected light arrays; only getShadowMask()
    // reads in.
    const finalUniforms = Object.assign(
      THREE.UniformsUtils.merge([THREE.UniformsLib.lights]),
      uniforms,
    );

    // Splice this permutation's active features into the core skeleton. The GPU render goldens
    // are the pixel guard (scripts/render-goldens.mjs).
    const composed = assemble(BODY_CEL_TEMPLATE, bodyCelActive(BODY_CEL_FEATURES, defines));

    const shaderMat = new THREE.ShaderMaterial({
      vertexShader: composed.vertexShader,
      fragmentShader: composed.fragmentShader,
      uniforms: finalUniforms,
      lights: true,
      defines: matDefines,
    });
    shaderMat.name = mat.name;
    // Carry extras forward (inspector).
    shaderMat.userData = { ...mat.userData };
    // Render-state DECLARED for applyRenderState (the sole writer) - the OR of the branches this
    // apply used to mutate inline. Cull side is always the material's own glTF side.
    const declaredState: RenderState = { side: resolveSide(mat) };
    if (ditherBlend || alphaBlend) {
      // ditherBlend: the engine draws the eff cards SrcAlpha/InvSrcAlpha with depth-test EQUAL
      // against a prepass (tests depth, does not write it - RenderDoc darkdramon eid 514). We have
      // no prepass, so the faithful translation is a normal transparent draw with depthWrite off,
      // or a card would occlude the cards behind it instead of blending.
      //
      // alphaBlend: smooth per-pixel alpha blend over the cel surface. A BLEND surface NEVER writes
      // depth - same rule, same reason (drawn against a depth PREPASS, tested EQUAL). A depth-writing
      // translucent draw stamps depth through its own transparent texels and hard-occludes whatever
      // is behind them - itself where the surface folds (cape/fin stacks) or the sibling behind it.
      // This used to be gated (depth-write on for single-sided blend bodies, off only for
      // double-sided membranes via noDepthWrite); that gate was the bug generator - every new
      // translucent sheet a fresh exception, and it broke the jesmon-x cape once its BLEND state was
      // recovered. Single-sided is not immune: culling removes BACK faces, not the far half of a
      // folded FRONT-facing sheet. Measured before flipping the default (in-place A/B, paused frame,
      // 28 models): dropping depth-write changed ZERO px on 24 and <= 2 px on cyberdramon; only the
      // reported-bug models move. Depth TEST stays on, so opaque geometry still occludes these.
      declaredState.blend = true;
    }
    if (hasUvDistort) {
      // Eff-fire layers (fb_01/fb_02, roster eff cards) are non-occluding fire overlays: the engine
      // draws every fireball layer with depth-WRITE off (RenderDoc apollomon_frame8704: fb_01 eid
      // 530 / fb_02 eid 538 both depthWrite=false). Our opaque fb_01 was writing depth over the
      // whole sphere and occluding the additive inner cores (fb_03/fb_04) behind it. Fire never
      // occludes - stop writing depth (unconditional; these are not marked transparent).
      declaredState.depthWrite = false;
    }
    if (defines.hasUnlitEmissive) {
      // Additive emissive-only cores (fb_03/fb_04). RenderDoc apollomon_frame8704 (eid 947/951):
      // color+alpha blend = SrcAlpha,One,Add - THREE.AdditiveBlending exactly - with depthWrite OFF
      // (LessEqual test). The cores ADD their light on top of the flame layers behind them (they
      // cannot be occluded), which is why they read bright in-game and why, as a plain alpha
      // material, the opaque fb_01 drew over them and they vanished.
      declaredState.additive = true;
      // Draw the additive cores AFTER the alpha fire. In-game the cores draw last (eids 947/951,
      // well after fb_01's 530); here the culprit is the fire composite - fb_01's alpha-blended soft
      // body (FireCompositeEffect Layer A) renders at renderOrder base+1 (glow at +2). At the cores'
      // default renderOrder 0 the orange soft body draws OVER them and its `dst*(1-srcA)` paints out
      // the additive white-hot core. Bumping past +1/+2 makes the cores composite on top so the
      // white core punches through the flame - matching the game (RE + GPU A/B: the ball-center
      // white-pixel count jumps ~10x, notes/fb01-fireball-recipe.md). A baked render_order still
      // wins via the manager's merge (baked over declared).
      declaredState.renderOrder = FIRE_ADDITIVE_CORE_RENDER_ORDER;
    }
    setDeclaredState(shaderMat, declaredState);
    if (defines.hasEmissive) {
      // Mirror the emissive inputs onto the ShaderMaterial as plain properties.
      // chr-cel renders emissive via its own uniforms (above); these are ONLY so
      // the selective-bloom scanner (bloom.isEmissiveSource -> needs .emissiveMap /
      // .emissive / .emissiveIntensity) still recognizes the mesh after the
      // material swap and builds its glow proxy. The ShaderMaterial ignores them.
      const sm = shaderMat as unknown as {
        emissive: THREE.Color;
        emissiveMap: THREE.Texture | null;
        emissiveIntensity: number;
      };
      sm.emissive = emissive!.clone();
      sm.emissiveMap = emissiveMap;
      sm.emissiveIntensity = emissiveIntensity;
    }
    shaderMat.customProgramCacheKey = () => bodyCelCacheKey(BODY_CEL_FEATURES, defines);
    return shaderMat;
  }
}
