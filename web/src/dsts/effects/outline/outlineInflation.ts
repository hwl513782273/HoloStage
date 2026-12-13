// Runtime inflation of the inverted-hull outline shell. DSTS chrs ship a duplicate body (material
// `ouline` - Bandai typo) with inward normals; the game pushes each vertex along the object-space
// normal, which collapses the outline to ~0 at camera-facing convex edges. We deliberately improve on
// it: expand in CLIP space along the view-space normal's screen projection, scaled by gl_Position.w so
// the offset is a constant NDC fraction (fixed screen width, no edge gaps - Xrd/Persona-style).
//
// Built as its own ShaderMaterial (like eyeShine), NOT a MeshStandardMaterial clone + onBeforeCompile
// string-splice: the vertex program does the skinned view-space normal via three's own vertex
// ShaderChunks (`outline_inflation.vert.glsl`) so it stays correct under animation, and the fragment
// is a FLAT unlit tint (`outline_inflation.frag.glsl`) - the old lit clone only read black because
// the default tint is black. Engine RE (hull drawn twice, no tint): notes/dsts-re-appendix.md.

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import { getDstsRenderState } from '@shaders/shaderRegistry';
import { setDeclaredState } from '@shaders/renderstate/renderState';
import outlineVert from '@shaders/effects/outline/outline_inflation.vert.glsl?raw';
import outlineFrag from '@shaders/effects/outline/outline_inflation.frag.glsl?raw';

// Outline thickness as a fraction of the NDC half-extent (~ half the viewport
// height), applied after the perspective divide. ~0.0022 lands a touch over 1 px
// per 1000 px of canvas height - a thin, even line that no longer thins out at
// curved edges. Constant on screen regardless of chr size, depth, or zoom.
// Bump for thicker, drop for thinner.
const OUTLINE_THICKNESS = 0.0022;

/** True for the inverted-hull outline shells, read from the extractor-baked
 *  dispatch `role` (extras.dsts_render.role === 'outline_inflation'). The canonical
 *  replacement for the old outline `shader_hash` set + the `outline`/`ouline`
 *  material-name fallback; baked role == that combined signal (validated
 *  byte-identical). `selectShader` imports this to route outline meshes here;
 *  userData is copied onto the built material so it reads correctly post-dispatch. */
export function isOutlineMesh(mesh: THREE.Mesh): boolean {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of mats) {
    if (m && getDstsRenderState(m)?.role === 'outline_inflation') return true;
  }
  return false;
}

export class OutlineInflationEffect implements MaterialEffect {
  readonly effectName = EffectName.OutlineInflation;

  apply(mat: THREE.Material, mesh: THREE.Mesh, deps: EffectDeps): THREE.Material {
    // Editor Outline slider multiplies the base thickness. Guard against a
    // missing/NaN scale (fall back to 1x).
    const scale = Number.isFinite(deps.outlineThicknessScale) ? deps.outlineThicknessScale : 1;
    const thickness = OUTLINE_THICKNESS * Math.max(scale, 0);
    // Skinning is the only program axis (rides three's USE_SKINNING chunks in the vertex glsl).
    const skinning = (mesh as THREE.SkinnedMesh).isSkinnedMesh === true;
    // Editor tint in the linear working space (Color converts the sRGB representation on set,
    // matching how the former MeshStandardMaterial.color handled it).
    const tint = new THREE.Color(deps.outlineTint);

    const shaderMat = new THREE.ShaderMaterial({
      vertexShader: outlineVert,
      fragmentShader: outlineFrag,
      uniforms: {
        outlineThickness: { value: thickness },
        uOutlineColor: { value: new THREE.Vector3(tint.r, tint.g, tint.b) },
      },
      lights: false,
      defines: skinning ? { USE_SKINNING: '' } : {},
    });
    shaderMat.name = mat.name;
    // Carry the baked extras forward so isOutlineMesh (baked role) still reads true post-dispatch.
    shaderMat.userData = { ...mat.userData };
    // One program per skinning state (all outline materials share the graph, so three's cache reuses it).
    shaderMat.customProgramCacheKey = () => (skinning ? 'outlineInflation|s' : 'outlineInflation');

    // The hull renders front-faces only (the inverted normals point inward). 0x = outline off: at
    // zero thickness the shell collapses onto the body, so suppress it (no colour, no depth) rather
    // than z-fight the coincident geometry - depth-write off too, or the coincident shell would
    // occlude the body it sits exactly on top of. Render-state DECLARED for applyRenderState.
    setDeclaredState(
      shaderMat,
      thickness <= 0
        ? { side: THREE.FrontSide, colorWrite: false, depthWrite: false }
        : { side: THREE.FrontSide },
    );
    return shaderMat;
  }
}
