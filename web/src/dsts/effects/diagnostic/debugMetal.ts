// Visualize MeshStandardMaterial's metalnessFactor as flat grayscale,
// isolated from lighting and base color. A whole-scene diagnostic mode:
// `selectShader` returns this for every mesh under the `debug-metal`
// ShadingMode (mutually exclusive with the other modes via the editor dropdown).

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';

const METAL_OUTPUT = `gl_FragColor = vec4(metalnessFactor, metalnessFactor, metalnessFactor, 1.0);`;

export class DebugMetalEffect implements MaterialEffect {
  readonly effectName = EffectName.DebugMetal;

  apply(mat: THREE.Material, _mesh: THREE.Mesh, _deps: EffectDeps): THREE.Material {
    return patchMaterial(mat, METAL_OUTPUT, 'debug-metal');
  }
}

function patchMaterial(
  mat: THREE.Material,
  replacementFragment: string,
  cacheKey: string,
): THREE.Material {
  const std = mat as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial) {
    // Non-PBR material (e.g. a MeshMatcapMaterial we'd otherwise skip via
    // a prior claim) - render a dim flat color so unsupported meshes don't
    // confuse the visualization.
    return new THREE.MeshBasicMaterial({ color: 0x202020 });
  }
  const clone = std.clone();
  clone.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      replacementFragment,
    );
  };
  // Share one compiled shader program across all materials in the same debug
  // mode. Three.js still keys on internal defines (USE_METALNESSMAP etc.) so
  // materials with different feature sets still get distinct programs.
  clone.customProgramCacheKey = () => cacheKey;
  return clone;
}
