// Shared types for the viewer's effect pipeline.
//
// The game selects ONE shader program per draw, keyed on its `shader_hash`.
// The viewer mirrors that: `selectShader` (see `effects/selectShader.ts`)
// deterministically resolves each material+mesh to the single
// `MaterialEffect` that owns it (or null = vanilla glTF). The chosen effect's
// `apply()` returns the (possibly new) material. Effects can also hook
// `update()` for per-frame state (UV scrolling, etc.) and `postDispatch()`
// for per-mesh visibility adjustments after the material pass.
//
// See `effects/selectShader.ts` for the resolver, `effects/manager.ts` for
// the apply/lifecycle loop, and `effects/*.ts` for the implementations.

import type * as THREE from 'three';
import type { LightingRigUniforms } from '@shaders/inputs/lightingRig';
import type { CelClut } from '@shaders/inputs/celClut';

export type MaterialOrArray = THREE.Material | THREE.Material[];

/** The scene-wide shading mode `selectShader` dispatches on: the toon default
 *  (`chr-cel`), the PBR passthrough (`none`), and the whole-scene diagnostic
 *  overrides. Owned here (a shaders vocabulary concept); the viewer re-exports it
 *  for its UI consumers. */
export type ShadingMode =
  | 'none'
  | 'chr-cel'
  | 'wireframe'
  | 'debug-metal'
  | 'debug-rough'
  | 'debug-normal';

/**
 * Canonical identifier for every effect the viewer knows about. The string
 * values double as the entries in `shaderRegistry.json` for hash-dispatched
 * effects, and as the lookup key into the `EffectsManager` toggle state for
 * everything else.
 *
 * Defining as `as const` gives us a string-union type for type-checking
 * (no enum runtime overhead, and the JSON values can be statically narrowed
 * against the union).
 */
export const EffectName = {
  // ---- Hash-dispatched alpha-mode effects (auto-on, no UX toggle) --------
  /** glTF MASK semantics: `alphaTest = cutoff`, transparent off. Optional
   *  double-sided. Dispatched per-shader via the recipe catalog. */
  MaskAlpha: 'mask_alpha',
  /** glTF BLEND semantics: transparent on, depthWrite off. Optional opacity
   *  constant. Optional double-sided. */
  BlendOpacity: 'blend_opacity',
  // ---- Hash-dispatched material-replacing effects ------------------------
  /** The RE'd 3-layer translucent fire composite: spawns sibling meshes for the
   *  soft lit body (A) + the emissive glow (C) over the ChrCel-lit fire core (B).
   *  A `postDispatch`-only lifecycle effect (owns its sibling meshes, no material
   *  selection). See notes/fire-effects.md. */
  FireComposite: 'fire_composite',
  /** Camera-facing billboard for the fb_02 head-fireball ring (and any material
   *  the extractor bakes `dsts_render.billboard.bone` onto): feeds the attach
   *  bone's world position + scale as a per-frame uniform so the ChrCel/glow
   *  vertex shaders rebuild the quad on the camera basis. A `postDispatch` +
   *  `update` lifecycle effect (no material selection); the in-shader bone
   *  reconstruction can't survive the meshopt bind chain. See
   *  notes/fb01-fireball-recipe.md. */
  Billboard: 'billboard',
  /** The chr depth prepass: spawns a depth-only sibling per TRANSPARENT chr mesh and
   *  flips the mesh itself to `depthFunc EQUAL`, reproducing the engine's z-prepass so
   *  overlapping chr surfaces resolve to ONE surface per pixel instead of compositing.
   *  Order-independent by construction, which is the point - three sorts transparent
   *  OBJECTS, never the triangles inside one, and a single `wing` primitive can hold
   *  188 disjoint surfaces. A `postDispatch`-only lifecycle effect (owns its sibling
   *  meshes, no material selection). See effects/chrDepthPrepass.ts. */
  ChrDepthPrepass: 'chr_depth_prepass',
  // ---- Slot/role-dispatched -------------------------------------------------
  /** UV2.v offset on `<chr>_eye_overlay` atlas textures to pick which
   *  expression row the body samples. A `postDispatch`-only effect (no
   *  material selection). */
  EyeOverlayScroll: 'eye_overlay_scroll',
  /** Time-driven diffuse UV scroll for effect meshes whose canonical shader
   *  animates its texcoords (`uv = uv0 + frac(time * ScrollSpeedSet1U)`):
   *  Lucemon SM's shadow ball, Ceresmon's leaves, Jupitermon/GraceNovamon
   *  energy. A lifecycle effect (no material selection) - the mesh keeps its
   *  dispatched shader; this only walks its diffuse `offset` every frame. */
  UvScroll: 'uv_scroll',
  /** Canonical animated material-uniform curves (the `.anim` a_su channels,
   *  carried as `extras.dsts_uniforms`). A lifecycle effect (no material
   *  selection) - the mesh keeps its dispatched shader; this samples each
   *  authored curve on the texture-anim clock and writes the uniform. */
  UniformAnim: 'uniform_anim',
  /** MASK alpha-mode + per-row visibility. Each `LashRowEffect` instance
   *  carries the row it owns; all share this name so there's a single
   *  "show lashes" UX toggle. */
  LashRow: 'lash_row',
  /** Inflate the inverted-hull outline shell at draw time (replaces the
   *  prior export-time bake). Thickness scales with the chr's authored
   *  size so sub-world-scale rigs (Veemon, chr096, ...) don't blob. Reads
   *  `deps.outlineTint` for the shell color. Selected by `selectShader` for
   *  `outline`/`ouline` meshes under the toon (chr-cel) mode. */
  OutlineInflation: 'outline_inflation',
  /** Additive wet-eye highlight for the separate `eye_L`/`eye_R` (and
   *  `eye_C`/`eye_*01`) hemisphere meshes - the ones carrying the matcap
   *  `InnerGrowAValue` slot (`<chr>e01h`). Samples that atlas at the mesh's
   *  AUTHORED TEXCOORD_0 (the game's eye_L/eye_R fp.asm sample the diffuse at
   *  v5.xy; a per-digimon e01h places each chr's highlight in a small off-center
   *  UV patch), cropped by the per-vertex COLOR_0 + the b01m expression mask, and
   *  composited additively over the body-painted iris. Selected by `selectShader`
   *  via the `InnerGrowAValue` signature (the family spans many per-model hashes,
   *  like the outline), chr-cel mode only. */
  EyeShine: 'eye_shine',
  // ---- Shading modes (selected by `selectShader` from the ShadingMode) ------
  /** Faithful GLSL port of the chr cel/eye ubershader (one fused lighting
   *  model that owns its inner-glow/matcap/dither/cover-fray). The roster-wide
   *  toon default + the catch-all for every body / eye / cape / gem mesh that
   *  no distinct game shader (fire/transparency/lash) owns. */
  ChrCel: 'chr_cel',
  /** Wireframe rendering - whole-scene diagnostic override. */
  Wireframe: 'wireframe',
  /** Visualize metalnessFactor as flat grayscale - whole-scene diagnostic. */
  DebugMetal: 'debug_metal',
  /** Visualize roughnessFactor as flat grayscale - whole-scene diagnostic. */
  DebugRough: 'debug_rough',
  /** Visualize the per-fragment shading normal as RGB - whole-scene diagnostic. */
  DebugNormal: 'debug_normal',
} as const;

export type EffectName = (typeof EffectName)[keyof typeof EffectName];

/**
 * Externally-supplied state effects can read from. Mutated through
 * `EffectsManager.updateDeps()` so the manager can re-apply when relevant
 * inputs change (env cube loaded, expression row changed, mask arrived).
 */
export interface EffectDeps {
  /** The pane's render camera. Per-frame effects that place geometry relative to
   *  the view (billboard sort keys) read its current world matrix. */
  camera: THREE.Camera;
  /** Game cubemap for cel-mode metallic reflection. Null until the async
   *  loader resolves; effects must tolerate `null`. */
  envCube: THREE.CubeTexture | null;
  /** Shared three.js Clock - `tick(dt)` deltas come from this; effects that
   *  also want absolute time can read `clock.getElapsedTime()`. */
  clock: THREE.Clock;
  /** Per-viewer elapsed-time scalar for the chr-cel noise-distortion overlay
   *  (`CHR_HAS_UV_DISTORT` / `hasFlowOverlay`). Every fire-overlay material on
   *  THIS viewer aliases this one holder into its `uFireTime` / `uFlowTime`
   *  uniform, and the viewer's render loop advances it once per frame by the
   *  texture-anim delta (`texDt`), resetting it to 0 on each model load so a
   *  paused-load golden is deterministic. Per-pane (not a module global) so
   *  split-pane views each run their own independent texture-anim clock - two
   *  panes must never co-advance one shared scalar. Mirrors the per-pane mixer. */
  fireClock: { value: number };
  /** Per-viewer screen-door switch, aliased into every chr-cel material's
   *  `uDitherCoverage`: 1 renders each dithered surface as its full coverage rather
   *  than the 4x4 pattern, for measuring a silhouette at a reduced resolution. 0 (the
   *  normal render) leaves the pattern exactly as drawn. */
  ditherCoverage: { value: number };
  /** Currently-selected eye-expression row (0 = open, 1 = closed,
   *  2 = smile, 3 = angry). */
  eyeExpressionRow: number;
  /** Total rows in the eye-expression atlas - fixed at 4 but plumbed
   *  through here so the constant has exactly one home. */
  eyeExpressionRowsTotal: number;
  /** b01m-derived alpha mask for the eye-shine matcap. Null until the
   *  per-chr async fetch resolves, or when the chr has no b01m baked. */
  eyeShineMask: THREE.Texture | null;
  /** a01s spec-atlas alpha mask for the chr-cel inner-glow rim (the
   *  `BackBufferSampler` slot, orphaned from the standard glTF channels so it's
   *  resolved once per model and shared across the chr's body submeshes). Null
   *  until resolved, or when the model has no chr-cel body material. */
  chrSpecMask: THREE.Texture | null;
  /** Whether the chr-cel inner-glow fresnel rim is on (the editor's Glow-rim
   *  toggle, chr-cel body only; default off). On = the asm-faithful full rim
   *  (`uGlowRimScale` = 1); off = 0. Seeds the uniform on freshly-built
   *  materials; the viewer also flips the live uniform in place
   *  (`setGlowRimEnabled`) so toggling needs no material rebuild. */
  glowRimEnabled: boolean;
  /** Color the inverted-hull outline shell renders in. Default 0x000000
   *  matches the game's cel outline; per-chr palette overrides (TODO:
   *  editor color picker) flow through this single source of truth. */
  outlineTint: THREE.ColorRepresentation;
  /** Multiplier on the inverted-hull outline's base thickness (the editor's
   *  Outline slider, cel/chr-cel only). 1 = default; 0 hides the shell. Pushed
   *  via `updateDeps` -> `applyAll` so `OutlineInflationEffect` rebuilds. */
  outlineThicknessScale: number;
  /** Per-model toon-ramp CLUTs for the chr-cel body lighting - the neutral
   *  diffuse ramp (`key`, common_clut) + the cool spec ramp (`fill`, clut001),
   *  baked into the glb and resolved by `celClutFromGltf` before the first
   *  applyAll. Null for a glb without baked ramps (foreign / pre-bake). Same
   *  per-model lifecycle as `envCube`: disposed on model switch. */
  celClut: CelClut | null;
  /** Whether the emitted fire meshes render (the editor's "Flame effects"
   *  toggle; default on). When false the manager hides the whole fire mesh (the
   *  `isUvDistortMaterial` flame-boil churn family) - a fire mesh drawn without
   *  its fire path is mis-rendered, so it's dropped rather than falling back to a
   *  vanilla material. */
  flameEffectsVisible: boolean;
  /** Whether the flaming-skin body overlay renders (the editor's "Flame body"
   *  toggle; default on). Distinct from `flameEffectsVisible`: this drives only
   *  the `hasFlowOverlay` boil overlay on the character's own lit skin
   *  (meramon/birdramon-type bodies) via `uFlowOverlayScale`. The mesh is never
   *  hidden - it's the character - so off just yields clean lit skin. */
  flameBodyVisible: boolean;
  /** Whether the additive eye-shine hemispheres render (the editor's "Eye shine"
   *  toggle; default on). When false the manager hides the matcap eye meshes
   *  under chr-cel so the body-painted iris shows clean (art-reference use). The
   *  meshes carry only the shine, no iris diffuse, so hiding them removes only
   *  the highlight. */
  eyeShineVisible: boolean;
  /** Viewer-synthesized lighting uniforms (SH ambient, substituted directional
   *  lights, fog) for the ported chr shader. Recomputed from the studio light
   *  rig whenever the preset/brightness changes (structural -> updateDeps ->
   *  applyAll). Null until the first lighting pass runs; `ChrCelEffect`
   *  tolerates null by falling back to zeroed ambient. */
  lightingRig: LightingRigUniforms | null;
}

/**
 * The pluggable unit of viewer-side rendering behavior. Implementations
 * live under `effects/`. The effect class is a pure transform: given a
 * material (and its mesh + shared deps), return the (possibly new) material.
 * Selection - which effect owns a given mesh - is NOT the effect's job; the
 * deterministic `selectShader` resolver decides that in one place.
 *
 * Lifecycle:
 *  1. `apply(mat, mesh, deps)` - called when `selectShader` chose this effect
 *     for the mesh. Return the (possibly new) material; may also mutate
 *     `mat.visible` / `mesh.userData`.
 *  2. `postDispatch(root, enabled, deps)` - optional, runs after the material
 *     loop on every applyAll for every registered lifecycle effect. Use for
 *     per-mesh visibility / texture-offset adjustments (e.g. scroll the
 *     eye-expression atlas row).
 *  3. `update(dt, deps)` - optional, called every frame for registered
 *     lifecycle effects. Use for UV scrolling, time-varying uniforms, etc.
 *  4. `dispose()` - optional, called on manager teardown.
 */
export interface MaterialEffect {
  readonly effectName: EffectName;
  apply(mat: THREE.Material, mesh: THREE.Mesh, deps: EffectDeps): THREE.Material;
  postDispatch?(root: THREE.Object3D, enabled: boolean, deps: EffectDeps): void;
  update?(dt: number, deps: EffectDeps): void;
  dispose?(): void;
}
