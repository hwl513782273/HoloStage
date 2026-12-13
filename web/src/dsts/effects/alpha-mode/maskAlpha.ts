// Apply glTF MASK alpha-mode to a material. Transparent off, depthWrite
// untouched, `alphaTest = cutoff`. Optional double-sided rendering for
// back-face pairs (insect wings authored without paired back-faces, etc.).
//
// Picked per material by `selectShader.ts` from the baked render role.

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import { setDeclaredState } from '@shaders/renderstate/renderState';

export interface MaskAlphaOptions {
  /** Discard threshold against per-pixel alpha. glTF default is 0.5. */
  cutoff?: number;
  /** When true, sets `material.side = DoubleSide`. */
  doubleSided?: boolean;
}

export class MaskAlphaEffect implements MaterialEffect {
  readonly effectName = EffectName.MaskAlpha;
  private readonly cutoff: number;
  private readonly doubleSided: boolean;

  constructor(opts: MaskAlphaOptions = {}) {
    this.cutoff = opts.cutoff ?? 0.5;
    this.doubleSided = opts.doubleSided ?? false;
  }

  apply(mat: THREE.Material, _mesh: THREE.Mesh, _deps: EffectDeps): THREE.Material {
    // Render-state (transparent off, MASK cut, cull side) DECLARED for applyRenderState. The
    // `doubleSided` opt is never passed as dispatched (side resolves to FrontSide); a baked
    // `cull: 'none'` still overrides it to DoubleSide via the manager's merge.
    setDeclaredState(mat, {
      transparent: false,
      alphaTest: this.cutoff,
      side: this.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    return mat;
  }
}
