// Viewer-side helpers over the canonical `extras.dsts` payload.
//
// The exporter stamps `material.extras.dsts = { shader_hash, ... }` on
// every material (see `data/dsts_extras.schema.json`, a vendored snapshot
// of the format contract - source of truth lives in the dsts-extractor
// repo). Three.js's
// GLTFLoader plumbs glTF material extras into `material.userData`. This
// module exposes typed accessors over that blob. Per-shader dispatch
// lives in `selectShader.ts`.

import type * as THREE from 'three';
import paramDictionary from '../data/shader_param_dictionary.json'; // 1.3.5.20c: 原为 ../../data（dsts-viewer src/data），拷入 HoloStage 后位于 web/src/data

/** Nymic uniform name -> canonical `uniform_id` (as a string), inverted from the
 *  vendored param dictionary. `extras.dsts.uniforms` is keyed by id (the engine
 *  slot's real identity); viewer code keys on the community Nymic name, so this
 *  resolves one to the other. The dictionary has no Nymic-name collisions across
 *  ids (verified over the roster), so the inversion is unambiguous. */
const UNIFORM_NAME_TO_ID: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  const params =
    (paramDictionary as { params?: Record<string, { nymic_name?: string | null }> }).params ?? {};
  for (const [id, p] of Object.entries(params)) {
    if (p.nymic_name) map[p.nymic_name] = id;
  }
  return map;
})();

/** The canonical uniform_id (the `extras.dsts.uniforms` key) for a Nymic name. */
export function uniformIdForName(name: string): string | undefined {
  return UNIFORM_NAME_TO_ID[name];
}

/**
 * DSTS-specific extras the exporter stamps onto every material it produces.
 * Carries strictly canonical data - game-emitted shader hash and the
 * material's in-game texture-slot bindings. Interpretation (role labels,
 * effect dispatch keys) lives in viewer code, not here.
 *
 * The full schema is documented at `data/dsts_extras.schema.json` (a
 * vendored snapshot in this repo). Keep this interface aligned with that
 * schema when M2+ widens the payload.
 */
export interface DstsExtras {
  shader_hash?: string;
  /**
   * The asset stem this model exported from (`chr391`, `chr750`, `npc014a`,
   * `pc0001a`, etc.). Identical on every material; use it as the canonical
   * own-prefix when comparing against `texture_slots` stems to detect
   * cross-asset borrows.
   */
  model_id?: string;
  shader_filenames?: string[];
  /**
   * In-game shader uniform_name -> texture stem, decoded straight from the
   * .geom material cluster. Lets the viewer detect material categories by
   * the bindings the game itself uses (e.g. matcap meshes have an
   * `InnerGrowAValue` slot bound to `<chr>e01h`) instead of inventing
   * custom mesh-name suffixes.
   */
  texture_slots?: Record<string, string>;
  /**
   * In-game shader uniform_name -> glTF texture index. Parallel map to
   * `texture_slots`: stems are the canonical fact (what the .geom binds);
   * indices are the look-up convenience that points at the embedded
   * `gltf.textures[i]`. Populated by the .glb post-process bundler; older
   * pre-bundler GLBs may omit it (viewers should fall back to stem-matching
   * via image names).
   */
  texture_indices?: Record<string, number>;
  /**
   * In-game shader uniform_name -> constant value tuple (1-4 floats) decoded
   * from the material cluster's uniform slots. Populated by M2; older
   * GLBs may omit it. Read via `getDstsUniform()` so consumers don't have
   * to null-guard nested lookups.
   */
  uniforms?: Record<string, number[]>;
  /**
   * Vertex-stream names present on this material's mesh (e.g. `Position`,
   * `Normal`, `UV`, `UV2`, `Colour`). Used by viewer effects to detect
   * material categories (the eye-overlay materials are the ones that sample
   * b01 via UV2). Populated by M2.
   */
  vertex_streams?: string[];
  /**
   * The .geom mesh record's `material_name`. Debug aid only - viewer
   * effects must not key off substrings of this name (use
   * `texture_slots` + `shader_hash` instead). Populated by M2.
   */
  material_name?: string;
}

/** Legacy `overlay_mode` classification the extractor still bakes. The viewer NO
 *  LONGER branches on it: RE proved the two "families" run the byte-identical body fp
 *  (meramon "composite" == birdramon "distort", capture eid 573 == 470), so every
 *  flaming-skin body takes the single `CHR_HAS_FLOW_OVERLAY` path. Kept only to type
 *  the baked field; its presence is what grants the `flowOverlay` feature in resolve.ts. */
export type FlameOverlayMode = 'composite' | 'distort';

/**
 * Recovered per-draw render/shading state the exporter bakes onto a material as
 * the fenced sibling `extras.dsts_render` (a peer of `dsts`, never a key inside
 * it); schema `data/dsts_render.schema.json`. Every key is optional and sparse -
 * an absent key means engine/glTF default - and the contract lets later exports
 * add keys and enum values, so readers ignore what they do not recognize.
 * Canonical-recovered, not invented: per-draw state comes from RenderDoc captures,
 * per-program facts from the DXBC disassembly. `provenance` documents how each
 * recovered entry was established.
 */
export type DstsWrap = 'repeat' | 'clamp' | 'mirror';
export interface DstsSampler {
  wrap_u?: DstsWrap;
  wrap_v?: DstsWrap;
}
export interface DstsBlend {
  src: string;
  dst: string;
  op: string;
}

export interface DstsRenderState {
  /** Primary dispatch role baked by the extractor (extras.dsts_render.role), the
   *  canonical replacement for the shader_hash / signature dispatch. Absent =
   *  chr_cel catch-all (the monolith default). See seed table shader_behavior.json. */
  role?:
    | 'chr_cel'
    | 'eye_shine'
    | 'outline_inflation'
    | 'mask_alpha'
    | 'lash_row'
    | 'blend_opacity';
  /** The material's non-payload-derivable behavior modules (snake_case), baked by
   *  the extractor. Each maps 1:1 to a ChrCel `CHR_HAS_*` define; the payload-derived
   *  MAP/NORMAL_MAP/EMISSIVE presence stays consumer-derived from texture bindings. */
  shader_behavior?: string[];
  /** Override authored alpha-mode to a smooth per-pixel BLEND. Only ever
   *  `'BLEND'`; OPAQUE/MASK are the authored default and never baked here. */
  alpha_mode?: 'BLEND';
  /** Faces the draw discards, in glTF winding terms. Absent = `'back'`. */
  cull?: 'none' | 'back' | 'front';
  /** Per-draw sampler state keyed by the fragment program's texture resource name;
   *  `$ColorSampler` is the albedo (the material's `map`). The eff-card vertex shader
   *  adds `OffsetSet1` to UV0 with no frac and no clamp, so what happens outside
   *  [0,1] is decided purely here - state the `.asm` cannot carry, and glTF's empty
   *  sampler defaults to REPEAT on both axes. The eff atlases want Wrap U + ClampEdge V;
   *  without the clamp the opaque bottom row wraps onto the transparent top and
   *  fringes the card edge. */
  samplers?: Record<string, DstsSampler>;
  /** The exact blend state when it is not the standard alpha blend. The viewer
   *  implements additive (`src_alpha, one, add`): `AdditiveBlending` + `transparent`
   *  + no depth-write, baked on emissive cores the engine draws additive (Apollomon's
   *  fb_03/fb_04 head-fireball inner cores). Distinct from `alpha_mode:'BLEND'`
   *  (normal SrcAlpha/InvSrcAlpha). */
  blend?: DstsBlend;
  /** Flaming-skin body fp family (`composite` | `distort`). Present ONLY on the
   *  flame-body materials; absent everywhere else. Selects the ChrCel flow branch
   *  downstream and grants the `flowOverlay` load-time feature (see resolve.ts). */
  overlay_mode?: FlameOverlayMode;
  /** Draw the material with depth-WRITE off (fire overlays never occlude). Baked
   *  on all four Apollomon fireball layers; the additive cores already imply it,
   *  but it also covers the OPAQUE-but-non-occluding fb_01 no blend field can
   *  express. Recovered per-draw (rdc-fire-depth.py); absence = engine default. */
  depth_write?: boolean;
  /** Camera-facing billboard: the material's vertex program maps the object quad
   *  onto a camera basis anchored at `bone` (an index into the skin's `joints`).
   *  The viewer feeds `skeleton.bones[bone].matrixWorld` as a per-frame uniform
   *  (can't reconstruct it in-shader on the meshopt glb). Baked on fb_02
   *  (0xcef1bb79). See BillboardEffect + notes/fb01-fireball-recipe.md. */
  billboard?: { bone: number };
  /** Does this material's fragment program implement the 4x4 Bayer/17 screen-door
   *  dither? A mechanical DXBC fact baked by the extractor (`extras.dsts_render`),
   *  recovered from the by-hash corpus, the finer by-stem corpus, and a per-hash
   *  runtime override (chronomon dm/hm bake `false`). The sole source of this decision
   *  - the viewer holds no hash tables. ABSENT only for the handful of programs whose
   *  colour pass is in NEITHER corpus; chrCel.ts falls back to the CoverSampler gate
   *  for exactly those. */
  screen_door?: boolean;
  /** Does the fragment program run an ungated top-level alpha discard (threshold =
   *  the material's `CoverSampler` uniform)? Mechanical DXBC fact baked by the
   *  extractor - the sole source. Absent = no top-level discard (chrCel.ts reads that
   *  as false, the same as "not in the old set"). */
  alpha_test?: boolean;
  // --- Per-material appearance/state overrides relocated from the viewer's
  // catalog.ts (Phase B: the viewer holds no per-material data). Sparse; absent =
  // no override. See the extractor's render_state.json.
  /** three renderOrder for stacked coplanar energy layers (Gallantmon X core stack). */
  render_order?: number;
  /** Force `material.depthWrite = false` UNCONDITIONALLY (opaque stacked layers -
   *  gallantmon-x's center cores), unlike the transparency-gated depth_write. The
   *  extractor only ever bakes this `true` ("force it off"); resolve.ts applies it
   *  on `=== true`. (Was typed `false` here, which is what led the resolver to test
   *  `=== false` and silently never fire - the gallantmon-x core regression.) */
  force_no_depth_write?: boolean;
  /** Keep the material out of the chr depth prepass (insect wings, blackshadow smoke). */
  no_depth_prepass?: boolean;
  /** Override uDiffuseAlpha with a constant [r,g,b,a] where the baked value mismatches runtime. */
  diffuse_color?: readonly [number, number, number, number];
  /** Explicit flat emissive [r,g,b] for a flat-emissive-only mesh (parallelmon core02). */
  flat_emissive_color?: readonly [number, number, number];
  /** Per-mesh effMask dissolve cutoff (Gallantmon X sword eff meshes). */
  eff_mask_threshold?: number;
  /** Vertex-colour degamma exponent, pow(vcol.rgb, g) (chr805 smoke/body). */
  vertex_color_gamma?: number;
  /** Drop the diffuse atlas, render a WHITE albedo through the lit path (parallelmon core03). */
  white_albedo?: boolean;
  /** Force the mesh opaque, overriding the DiffuseAlpha.w<1 auto-blend (center_blue). */
  opaque?: boolean;
  /** Flat-card cutout preset ('opaque' | 'translucent'). */
  card?: 'opaque' | 'translucent';
  /** Mark the mesh as its own bloom proxy (bright HDR card without an emissiveMap). */
  bloom_self_proxy?: boolean;
  /** FENCED viewer-interpretation hints (NOT canonical game facts): bloom compensation. */
  viewer_hints?: { rim_gain?: number; white_hot?: boolean };
  /** Standalone-role config: the eye-lash expression row (0-3 | 'special'). */
  lash_row?: 0 | 1 | 2 | 3 | 'special';
  /** Standalone-role config: the mask_alpha (hair) alpha-test cutoff. */
  mask_cutoff?: number;
  /** The upper-eye shading shell (eye_s): rides ChrCel BLEND under chr-cel, HIDDEN
   *  in every other mode (no valid interpretation there). Baked marker replacing the
   *  roster-exclusive eye_s shader_hash predicate. */
  eye_shadow?: boolean;
  provenance?: string;
}

/**
 * Read the DSTS extras blob the exporter stamped onto a material. Returns
 * `null` when the material wasn't produced by our pipeline (e.g. a viewer-
 * synthesized matcap or any third-party glTF loaded for testing).
 */
export function getDstsExtras(mat: THREE.Material): DstsExtras | null {
  const ud = mat.userData as { dsts?: DstsExtras } | undefined;
  return ud?.dsts ?? null;
}

/**
 * Read the recovered render-state the exporter baked onto a material. Returns
 * `null` for materials with no baked state (the default) and for models
 * exported before the render-state bake existed. Survives the `userData`
 * shallow-spreads in `chrCel`/`bodyOverlay` (a top-level key like `dsts`).
 */
export function getDstsRenderState(mat: THREE.Material): DstsRenderState | null {
  const ud = mat.userData as { dsts_render?: DstsRenderState } | undefined;
  return ud?.dsts_render ?? null;
}

/** The recovered sampler state of the material's albedo (its `map`), keyed in the
 *  baked `samplers` by the program's albedo resource name, or `null` when none was
 *  recovered (glTF default: repeat on both axes). */
export function getDstsAlbedoSampler(mat: THREE.Material): DstsSampler | null {
  return getDstsRenderState(mat)?.samplers?.['$ColorSampler'] ?? null;
}

/** The baked camera-facing-billboard descriptor (attach-bone index into the
 *  skin's `joints`), or `null` when the material is not a billboard. Read off
 *  the recovered render-state; survives chrCel's `userData` spread. */
export function getDstsBillboard(mat: THREE.Material): { bone: number } | null {
  const b = getDstsRenderState(mat)?.billboard;
  return b && Number.isInteger(b.bone) ? b : null;
}

/** True iff this material is a camera-facing billboard card, read from the baked
 *  module set (extras.dsts_render.shader_behavior includes `billboard`). Covers
 *  cards with a baked attach bone and those whose bone chrCel resolves from the
 *  skin. userData is copied onto the built material, so this reads correctly pre-
 *  and post-dispatch. */
export function isBillboardMaterial(mat: THREE.Material): boolean {
  return getDstsRenderState(mat)?.shader_behavior?.includes('billboard') ?? false;
}

/** True iff this material is the additive matcap eye-shine hemisphere, read from
 *  the extractor-baked dispatch `role` (extras.dsts_render.role === 'eye_shine').
 *  The canonical replacement for the old `InnerGrowAValue` slot signature; baked
 *  role == that signature (validated byte-identical). Survives dispatch (userData
 *  is copied onto the built material), so it reads correctly pre- and post-dispatch. */
export function isMatcapMaterial(mat: THREE.Material): boolean {
  return getDstsRenderState(mat)?.role === 'eye_shine';
}

/** True iff this material is the `eye_s` upper-eye shading shell. Under chr-cel it
 *  rides the ChrCel catch-all with a baked BLEND alpha (a soft translucent tint over
 *  the eyes); outside chr-cel it has no valid interpretation and renders as an opaque
 *  blue blob, so the manager hides it there - like the outline + eye-shine layers.
 *  Read from the baked `extras.dsts_render.eye_shadow` marker (the canonical
 *  replacement for the roster-exclusive eye_s shader_hash predicate). */
export function isEyeShadowMaterial(mat: THREE.Material): boolean {
  return getDstsRenderState(mat)?.eye_shadow === true;
}

/** True iff this material is the noise-distortion (fire flame-boil) churn family,
 *  read from the extractor-baked module set (extras.dsts_render.shader_behavior
 *  includes `uv_distort`). The canonical replacement for the old `chr_fNNn`
 *  normalMap-stem + `ScrollSpeedSet2U` signature (which also drove the removed
 *  UV_DISTORT_NOISE_STEM filename parse); baked module == that signature (validated
 *  byte-identical). ChrCel warps the diffuse UV by the scrolling noise
 *  (`CHR_HAS_UV_DISTORT`). userData is copied onto the built material, so this reads
 *  correctly pre- and post-dispatch (it gates the Flames toggle / shadow exclusion /
 *  effects availability + the fire composite). */
export function isUvDistortMaterial(mat: THREE.Material): boolean {
  return getDstsRenderState(mat)?.shader_behavior?.includes('uv_distort') ?? false;
}

/**
 * Match any eye-overlay material: one whose `texture_slots` bind a `b01`
 * family sclera/eyelid atlas (a stem ending exactly `b01`). The iris layer
 * (`p01` or `b01p`) is optional - "mask"-shape eyes (skullgreymon, devimon,
 * icedevimon) carry only `b01` and composite as lerp(a01, b01, b01.alpha).
 *
 * Shared by the eye-overlay TEXTURE bake (`modelViewer/eyeOverlayBake`) and the
 * `EyeOverlayScrollEffect` row scroll, so both agree on which meshes are eyes.
 *
 * `endsWith('b01')` deliberately excludes the `b01p` iris (ends `b01p`),
 * the `b01m` mask atlas (ends `b01m`), and the `b01em` glow (ends `b01em`).
 */
export function isEyeOverlayMaterial(mat: THREE.Material): boolean {
  const slots = getDstsExtras(mat)?.texture_slots;
  if (!slots) return false;
  const entries = Object.entries(slots);
  if (!entries.some(([, stem]) => stem.endsWith('b01'))) return false;

  // `b01` is a generic secondary-overlay atlas, not exclusively an eye texture.
  // A few chrs bind it as a body surface-detail overlay through a NORMAL slot
  // rather than as an eye sclera. Solarmon's main body (`chr728`,
  // OverlayNormalSampler=chr728b01) is the roster's only FULL body that does so,
  // and baking the eye composite over it smears the sclera across his whole
  // body (he rendered gray/black instead of orange). Distinguish real eyes: they
  // bind their sclera on a COLOR slot (`OverlayColorSampler*`) or carry an iris
  // (`p01`/`b01p`). A mesh with neither that ALSO reflects the env cubemap
  // (`chr_env`) is a reflective body, not an eye card - skip it. Mask-shape eyes
  // (skullgreymon) are non-reflective, so they still bake.
  const hasColorSclera = entries.some(
    ([slot, stem]) => stem.endsWith('b01') && /color/i.test(slot),
  );
  const hasIris = entries.some(([, stem]) => isIrisStem(stem));
  const reflective = entries.some(([, stem]) => stem === 'chr_env');
  if (reflective && !hasColorSclera && !hasIris) return false;
  return true;
}

/** True for an iris-atlas stem in any of its naming conventions: `p01`
 *  (clockmon, wisemon), or the `...01p` suffix variants `b01p` (octomon,
 *  andromon) and `a01p` (groundlocomon). */
export function isIrisStem(stem: string): boolean {
  return stem.endsWith('p01') || stem.endsWith('01p');
}

/** Does this material's emissive map ride UV2 - the eye/face expression-row atlas
 *  that EyeOverlayScrollEffect walks - rather than the diffuse UV0? True ONLY for
 *  eye/face overlays, whose emissive is an iris (`p01`/`01p`) or sclera (`b01`)
 *  expression atlas. The body-glow emissive (`LightPixelProj` -> `<model>a##em`)
 *  is sampled on UV0: the game reads it at the diffuse UV, same as the flesh (RE:
 *  meramon / alphamon body fp). Keying on the em atlas family - NOT "the mesh
 *  carries a UV2 stream" - is what keeps meramon-family fire bodies (which DO carry
 *  UV2) from tiling their a01em body glow across the mesh on UV2. */
export function isExpressionEmissiveMaterial(mat: THREE.Material): boolean {
  const em = getDstsExtras(mat)?.texture_slots?.LightPixelProj;
  if (!em) return false;
  // Iris (`p01`/`01p`) or any `b01`-family sclera/overlay glow (`b01`, `b01em`,
  // `b01p`). Body glow is the `a##em` family (`a01em`, `a02em`) - never `b01`/`p01`.
  return isIrisStem(em) || em.includes('b01');
}

/** Resolve the texture stem bound to `slot` on this material, or null if
 *  the slot is unbound (or the material has no extras at all). */
export function getDstsTextureSlot(mat: THREE.Material, slot: string): string | null {
  return getDstsExtras(mat)?.texture_slots?.[slot] ?? null;
}

/** Resolve the glTF texture index bound to `slot` on this material. Returns
 *  null if the slot is unbound, or if the GLB pre-dates the post-process
 *  bundler that populates `texture_indices`. Look the index up against
 *  `gltf.parser.getDependency('texture', idx)` (load-time) or against the
 *  parser's cached `gltf.textures` (post-load). */
export function getDstsTextureIndex(mat: THREE.Material, slot: string): number | null {
  return getDstsExtras(mat)?.texture_indices?.[slot] ?? null;
}

/** Resolve one of this material's shader uniforms by its Nymic name, or null when
 *  the uniform isn't bound. `extras.dsts.uniforms` is keyed by uniform_id, so the
 *  name maps to its id first. Tuples are 1-4 floats; callers reinterpret components
 *  as needed (some uniforms pack u32s into the float slot). */
export function getDstsUniform(mat: THREE.Material, name: string): number[] | null {
  const id = uniformIdForName(name);
  return (id != null ? getDstsExtras(mat)?.uniforms?.[id] : undefined) ?? null;
}

/** id -> Nymic name, for humanising the id-keyed `extras.dsts.uniforms` in the
 *  inspector readout. An id with no Nymic name keeps its numeric key. */
const UNIFORM_ID_TO_NAME: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const [name, id] of Object.entries(UNIFORM_NAME_TO_ID)) map[id] = name;
  return map;
})();

/** The material's uniforms re-keyed by Nymic name where known, for display only
 *  (the inspector). Values are untouched; unknown ids keep their numeric key. */
export function getDstsUniformsByName(mat: THREE.Material): Record<string, number[]> | null {
  const uniforms = getDstsExtras(mat)?.uniforms;
  if (!uniforms) return null;
  const out: Record<string, number[]> = {};
  for (const [key, value] of Object.entries(uniforms)) out[UNIFORM_ID_TO_NAME[key] ?? key] = value;
  return out;
}

/** True iff this material's mesh streams the named vertex attribute
 *  (e.g. `UV2`, `Colour`). Used by composer effects to detect category
 *  signatures without resorting to mesh-name heuristics. */
export function hasDstsVertexStream(mat: THREE.Material, stream: string): boolean {
  return getDstsExtras(mat)?.vertex_streams?.includes(stream) === true;
}

/** True iff ANY of `mat`'s slot materials are matcap-bound. */
export function meshHasMatcapMaterial(
  mat: THREE.Material | THREE.Material[] | null | undefined,
): boolean {
  if (!mat) return false;
  const mats = Array.isArray(mat) ? mat : [mat];
  return mats.some(isMatcapMaterial);
}
