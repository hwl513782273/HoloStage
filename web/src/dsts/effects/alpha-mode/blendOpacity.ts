// Apply glTF BLEND alpha-mode to a material. Transparent on, alphaTest 0,
// depthWrite off. Optional constant `opacity` (the glTF `baseColorFactor.a`
// surfaced as Three.js `Material.opacity`).
//
// Cull side is NOT this effect's concern - two-sided rendering is recovered
// render-state, applied after the shade stage by `applyRenderState` from the
// baked `extras.dsts_render.cull` (see renderstate/resolve.ts).
//
// Picked per material by `selectShader.ts` from the baked render role.

import type * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import { setDeclaredState } from '@shaders/renderstate/renderState';

export interface BlendOpacityOptions {
  /** Constant baseColorFactor.a override. Omit to leave the loader's
   *  default in place (typically 1, with per-pixel alpha doing the work). */
  opacity?: number;
}

export class BlendOpacityEffect implements MaterialEffect {
  readonly effectName = EffectName.BlendOpacity;
  private readonly opacity: number | undefined;

  constructor(opts: BlendOpacityOptions = {}) {
    this.opacity = opts.opacity;
  }

  apply(mat: THREE.Material, _mesh: THREE.Mesh, _deps: EffectDeps): THREE.Material {
    // Constant opacity (never supplied as dispatched) is a plain material property, not render-state.
    if (this.opacity !== undefined) mat.opacity = this.opacity;
    // Render-state (transparent on, no cut, depth-write off) is DECLARED for applyRenderState.
    setDeclaredState(mat, { blend: true, alphaTest: 0 });
    return mat;
  }
}
