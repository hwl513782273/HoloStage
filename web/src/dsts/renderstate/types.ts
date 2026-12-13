// Viewer interpretation types. History: notes/archive/material-recipe-catalog.md.
//
// The mental model: the exporter emits a canonical material DECLARATION
// (`extras.dsts` / `extras.dsts_render` - which program, texture slots, uniforms,
// and the baked render-state); the viewer is the INTERPRETER. `resolve.ts` reads
// that declaration once and maps it into the `state` stage defined here:
//
//   state   - the material's render-state (cull side, depth, blend, alpha test,
//             draw order). Applied generically by `applyRenderState`, layered on
//             whatever shader `selectShader` chose (the BxDF doesn't own it).
//
// A material's render-state has TWO sources, merged by the manager into one
// RenderState before `applyRenderState` (the SOLE writer) runs:
//   - the selection effect DECLARES its own (`userData.dstsDeclaredState`) - a
//     chr-cel BLEND body's smooth-blend, an eye-shine's additive, a mask's alphaTest;
//   - the baked `extras.dsts_render` maps to more here via `resolveRecipe`.
// The baked half WINS on overlap (`{...declared, ...baked}`), reproducing the old
// "applyRenderState runs after apply" precedence exactly.
//
// (History: this was once a per-material recipe CATALOG that also owned a `shade`
// stage - the per-shader dispatch - and a `resolve` stage of load-time feature
// grants. Every per-material decision is now baked by the extractor, per-shader
// dispatch moved to the baked `role` in selectShader.ts, the load-time inputs each
// moved onto their own body_cel feature's `resolve` descriptor
// (body_cel/features/*/resolve.ts, run by resolveFeatureTextures), and the catalog
// is gone; only the `state` interpretation stage remains here.)

import type * as THREE from 'three';

/** A material's render-state, merged from the selection effect's declared state and the baked
 *  `extras.dsts_render`. `applyRenderState` is the SOLE writer that turns these into live
 *  material/mesh properties. Two flavours of field:
 *
 *  - PRIMITIVES map 1:1 onto a material property (`transparent`, `side`, `alphaTest`, ...).
 *  - SEMANTIC fields expand to a fixed combo of primitives, applied AFTER them in a deterministic
 *    order (`blend` -> transparent + depthWrite off; `additive` -> + AdditiveBlending; etc.), so
 *    the net state matches the old inline sets exactly. */
export interface RenderState {
  // ---- Primitives (map 1:1 onto a material property) -----------------------
  /** Cull side (`material.side`). The effect's own glTF side, declared instead of set in the
   *  constructor; the baked `doubleSided` (below) still expands to DoubleSide over it. */
  side?: THREE.Side;
  /** `material.transparent`. Alpha-mode MASK bodies declare `false`; BLEND / additive declare
   *  `true` (usually via the `blend` / `additive` semantic fields, which set it too). */
  transparent?: boolean;
  /** `material.alphaTest` - the MASK discard cutoff (0 = no cut). */
  alphaTest?: number;
  /** `material.colorWrite` - false for the collapsed (0x) outline shell, which writes only depth. */
  colorWrite?: boolean;
  /** `material.depthTest`. Rarely set; here for completeness of the render-state block. */
  depthTest?: boolean;
  /** Normal alpha BLEND: transparent ON + depth-WRITE off (a translucent chr surface never writes
   *  depth - it has no depth prepass here, so a depth-writing translucent draw self-occludes; see
   *  ChrCel's alphaBlend note). Semantic shorthand for `{ transparent: true }` + depthWrite off. */
  blend?: boolean;
  // ---- Semantic fields (expand to a combo of primitives) -------------------
  /** Force two-sided cull - single-sheet capes/cloth the engine draws NoCull,
   *  whose per-`.shad` rasterizer state `extras.dsts` doesn't carry yet. See
   *  notes/two-sided-cull-investigation.md. */
  doubleSided?: boolean;
  /** Draw the material ADDITIVE (`SrcAlpha,One`), transparent, no depth-write -
   *  emissive cores the engine draws additive. Recovered from the per-draw OM
   *  blend state (baked as an additive `extras.dsts_render.blend`, mapped in
   *  resolve.ts). Applied generically by `applyRenderState`, layered on whatever
   *  BxDF `selectShader` picked. */
  additive?: boolean;
  /** Disable depth WRITE (`material.depthWrite = false`) unconditionally - unlike
   *  `noDepthWrite`, this is NOT gated on the material being transparent, so it works on an
   *  OPAQUE mesh. For stacked opaque energy layers that must depth-TEST against the scene
   *  (the body occludes them) but must NOT occlude EACH OTHER via depth - the Gallantmon (X)
   *  center_white core is inside the center_blue shell, so if either writes depth the shell
   *  wins; with neither writing depth they layer by `renderOrder` (painter's) while the
   *  opaque body still occludes both. Prefer this over `depthTest:false`, which would also
   *  let the mesh draw over the body. */
  depthWrite?: boolean;
  /** Draw order override (three's `Object3D.renderOrder`). Higher draws later = on top.
   *  For STACKED coplanar energy layers whose intended layering is not resolved by depth
   *  alone - the Gallantmon (X) sword core stack draws center_pt (lowest) < center_blue <
   *  center_white (on top). Applied generically by `applyRenderState`. */
  renderOrder?: number;
  /** Stop the transparent draw from writing depth. Set for a DOUBLE-SIDED BLEND
   *  surface (baked `alpha_mode:'BLEND'` + `cull: 'none'`, mapped in resolve.ts):
   *  a two-sided translucent membrane - fire-tail cloth, insect wings, halo crests
   *  - self-occludes if it writes depth, because its near faces / fray edges stamp
   *  depth over the far half of the same mesh. Depth TEST stays on, so opaque
   *  geometry still occludes it correctly; only its own faces stop hiding one
   *  another. `applyRenderState` gates this on the material actually being
   *  transparent, so an opaque (flame-off / PBR) restore is untouched. */
  noDepthWrite?: boolean;
  /** Keep this material OUT of the chr depth prepass (`chrDepthPrepass.ts`), so it
   *  composites with other translucent surfaces instead of only the nearest one
   *  surviving per pixel.
   *
   *  The engine has TWO buckets for translucent chr surfaces, and the prepass is only
   *  the first. Confirmed in the prepass by capture: `glass`, `galaxy`, `hair`, the eff
   *  cards, and skullseadramon's `fin` (which reads exactly like prepass in game -
   *  blends over the body, but an overlapping fin vanishes rather than compositing).
   *  Confirmed NOT in it by direct in-game comparison: the insect `wing` family, whose
   *  wings visibly blend THROUGH each other.
   *
   *  The wing's second-bucket behaviour is order-dependent in game, and reproduces the
   *  engine's own quirks: kuwagamon's left wing blends over his right, but flip the
   *  camera and the right renders solid over the left; dinobeemon blends every wing pair
   *  except his upper front one. Those are engine bugs nobody notices at flight speed,
   *  and plain ordered transparency reproduces them for free - so this flag is the
   *  faithful choice, not a workaround. Do NOT "fix" the asymmetry.
   *
   *  Not yet recoverable from a capture: no frame on disk contains a `wing` drawcall at
   *  all, on any of the four models checked, even though the mesh is plainly visible in
   *  those same frames. Until that is explained this rides Nuffle's side-by-side. */
  noDepthPrepass?: boolean;
}

/** The merged behavior for one material, as mapped from its baked declaration: the `state`
 *  render-state fields merged. (The chr-cel BxDF "compose" flags are not a viewer-side stage - each
 *  body_cel feature derives its own activation from the baked material, and ChrCelEffect reads
 *  alpha_mode directly; the load-time feature inputs live on each feature's `resolve` descriptor.) */
export interface ResolvedRecipe {
  readonly state: RenderState;
}
