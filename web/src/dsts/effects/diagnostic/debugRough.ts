// Visualize MeshStandardMaterial's roughnessFactor as flat grayscale,
// isolated from lighting and base color. Sibling of `DebugMetalEffect` -
// see that file for the shared design notes.

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';

const ROUGH_OUTPUT = `gl_FragColor = vec4(roughnessFactor, roughnessFactor, roughnessFactor, 1.0);`;

export class DebugRoughEffect implements MaterialEffect {
  readonly effectName = EffectName.DebugRough;

  apply(mat: THREE.Material, _mesh: THREE.Mesh, _deps: EffectDeps): THREE.Material {
    const std = mat as THREE.MeshStandardMaterial;
    if (!std.isMeshStandardMaterial) {
      return new THREE.MeshBasicMaterial({ color: 0x202020 });
    }
    const clone = std.clone();
    clone.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        ROUGH_OUTPUT,
      );
    };
    clone.customProgramCacheKey = () => 'debug-rough';
    return clone;
  }
}
