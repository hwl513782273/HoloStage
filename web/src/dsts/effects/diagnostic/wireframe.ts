// Wireframe rendering pass - swap every material for a flat
// `MeshBasicMaterial` with `wireframe: true`. A whole-scene diagnostic mode:
// `selectShader` returns this for every mesh under the `wireframe` ShadingMode,
// overriding the per-mesh game shaders so you see the raw geometry.

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import { setDeclaredState } from '@shaders/renderstate/renderState';

export class WireframeEffect implements MaterialEffect {
  readonly effectName = EffectName.Wireframe;

  apply(mat: THREE.Material, mesh: THREE.Mesh, _deps: EffectDeps): THREE.Material {
    // Preserve the source material's diffuse color (or default to a
    // neutral mid-gray) so the wireframe is visible against typical
    // backgrounds. The MeshStandardMaterial's `color` carries the
    // per-material tint we want to reflect.
    const src = mat as { color?: THREE.Color };
    const color = src.color ? src.color.clone() : new THREE.Color(0x888888);

    const wireframeMat = new THREE.MeshBasicMaterial({
      color,
      wireframe: true,
    });
    wireframeMat.name = mat.name || mesh.name;
    Object.assign(wireframeMat.userData, mat.userData);
    // Render both sides - many DSTS meshes are single-sided and would show large empty patches
    // with culling on. DECLARED for applyRenderState (set AFTER the userData copy, which may carry
    // a stale declared state from the source material's non-diagnostic dispatch).
    setDeclaredState(wireframeMat, { side: THREE.DoubleSide });
    return wireframeMat;
  }
}
