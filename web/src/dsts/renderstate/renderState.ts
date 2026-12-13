// The `state` stage: apply a material's render-state to a live material, layered on top of whatever
// shader `selectShader` chose (the BxDF doesn't own cull side / depth / blend). `applyRenderState`
// is the SOLE writer of per-draw material render-state for dispatched materials: selection effects
// build the PROGRAM + UNIFORMS and DECLARE their render-state (`userData.dstsDeclaredState`), the
// manager merges that with the baked `resolveRecipe(mat).state` (baked wins on overlap), and calls
// this once. (The sibling-mesh passes - fireComposite / chrDepthPrepass - are single-writer on their
// own throwaway materials and are NOT dispatched through here.)

import * as THREE from 'three';
import type { RenderState } from '@shaders/renderstate/types';

/** Stash a selection effect's own render-state on the material it returns, for the manager to merge
 *  with the baked state and hand to `applyRenderState`. The effect's `apply()` sets the PROGRAM +
 *  UNIFORMS and calls this instead of mutating `transparent`/`side`/`depthWrite`/... inline. */
export function setDeclaredState(mat: THREE.Material, state: RenderState): void {
  (mat.userData as { dstsDeclaredState?: RenderState }).dstsDeclaredState = state;
}

/** Read the render-state a selection effect declared on a material (empty when none). */
export function getDeclaredState(mat: THREE.Material): RenderState {
  return (mat.userData as { dstsDeclaredState?: RenderState }).dstsDeclaredState ?? {};
}

/** Apply render-state to `mat`, idempotently. Must converge: it may run on a freshly-built
 *  ShaderMaterial or a restored vanilla glTF material across re-applies, so each field is set only
 *  when it actually changes (no needless `needsUpdate` version bump).
 *
 *  Fields are applied in a DETERMINISTIC order so the net state matches the old inline sets: the
 *  base primitives first (side, transparent, depthTest, alphaTest, colorWrite, renderOrder), THEN
 *  the semantic expansions (blend -> transparent + depthWrite off; additive -> + AdditiveBlending;
 *  doubleSided -> side DoubleSide; the unconditional / transparency-gated depth-write drops). */
export function applyRenderState(
  mat: THREE.Material,
  state: RenderState,
  mesh?: THREE.Object3D,
): void {
  // ---- Base primitives -----------------------------------------------------
  // Cull side. side is a program parameter for lit materials (FLIP/DOUBLE_SIDED), so a change
  // needs a recompile - but only on an actual change.
  if (state.side !== undefined && mat.side !== state.side) {
    mat.side = state.side;
    mat.needsUpdate = true;
  }
  // `transparent` / `depthTest` / `colorWrite` are pure draw state (no program recompile).
  if (state.transparent !== undefined && mat.transparent !== state.transparent) {
    mat.transparent = state.transparent;
  }
  if (state.depthTest !== undefined && mat.depthTest !== state.depthTest) {
    mat.depthTest = state.depthTest;
  }
  // alphaTest crossing 0 toggles the ALPHATEST define, so a change needs a recompile.
  if (state.alphaTest !== undefined && mat.alphaTest !== state.alphaTest) {
    mat.alphaTest = state.alphaTest;
    mat.needsUpdate = true;
  }
  if (state.colorWrite !== undefined && mat.colorWrite !== state.colorWrite) {
    mat.colorWrite = state.colorWrite;
  }
  // Draw-order override (three's Object3D.renderOrder) - a mesh-level property, so it needs the
  // owning object, not the material. For stacked coplanar layers whose intended front-to-back order
  // depth alone doesn't resolve (Gallantmon X sword core), and for the additive fire cores (drawn
  // after the alpha fire).
  if (mesh && state.renderOrder != null && mesh.renderOrder !== state.renderOrder) {
    mesh.renderOrder = state.renderOrder;
  }

  // ---- Semantic expansions -------------------------------------------------
  // Normal alpha BLEND: transparent on, depth-write off. A translucent chr surface never writes
  // depth (no depth prepass here; a depth-writing translucent draw self-occludes) - see ChrCel's
  // alphaBlend note. Pure draw state, no needsUpdate.
  if (state.blend) {
    if (mat.transparent !== true) mat.transparent = true;
    if (mat.depthWrite !== false) mat.depthWrite = false;
  }
  // Additive draw (baked additive `blend`, or ChrCel's unlit-emissive cores): the engine blends
  // `SrcAlpha,One`. Set the three-flag additive combo, only when it actually changes.
  if (state.additive && mat.blending !== THREE.AdditiveBlending) {
    mat.blending = THREE.AdditiveBlending;
    mat.transparent = true;
    mat.depthWrite = false;
    mat.needsUpdate = true;
  }
  // Two-sided cull (baked `cull: 'none'`): expands over the `side` primitive above.
  if (state.doubleSided && mat.side !== THREE.DoubleSide) {
    mat.side = THREE.DoubleSide;
    mat.needsUpdate = true;
  }
  // Unconditional depth-write OFF: stacked opaque energy layers that depth-TEST against the scene
  // (the body occludes them) but must not occlude EACH OTHER via depth, so they layer by renderOrder
  // (the sword core stack). Unlike noDepthWrite this is not gated on transparency.
  if (state.depthWrite === false && mat.depthWrite !== false) {
    mat.depthWrite = false;
  }
  // Double-sided BLEND membrane: drop depth-write so the two-sided translucent surface stops
  // occluding itself (see RenderState.noDepthWrite). Gated on the material actually being
  // transparent - the flag rides the baked BLEND state, but a flame-off / PBR restore leaves the
  // mesh opaque and must keep depth-write. depthWrite is pure draw state (no recompile).
  if (state.noDepthWrite && mat.transparent && mat.depthWrite !== false) {
    mat.depthWrite = false;
  }
  // Keep out of the chr depth prepass (see RenderState.noDepthPrepass). Stamped onto the material
  // rather than applied here, because the prepass is a postDispatch lifecycle effect that spawns
  // sibling meshes - it reads this when deciding who gets one. Materials are rebuilt per dispatch,
  // so there is nothing to clear.
  if (state.noDepthPrepass) {
    (mat.userData as { noDepthPrepass?: boolean }).noDepthPrepass = true;
  }
}
