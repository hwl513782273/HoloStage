// Visualize the per-fragment shading normal as RGB, isolated from lighting and
// base color. A whole-scene diagnostic mode: `selectShader` returns this for
// every mesh under the `debug-normal` ShadingMode (mutually exclusive with the
// other modes via the editor dropdown).
//
// We replace `<opaque_fragment>`, by which point `normal` is the fully
// normal-mapped, view-space unit normal - so the output reflects the material's
// bound normalMap (including the baked eye-overlay normal), not just geometry.
// Encoded the classic way: rgb = normalize(normal) * 0.5 + 0.5.

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';

const NORMAL_OUTPUT = `gl_FragColor = vec4( normalize( normal ) * 0.5 + 0.5, 1.0 );`;

export class DebugNormalEffect implements MaterialEffect {
  readonly effectName = EffectName.DebugNormal;

  apply(mat: THREE.Material, _mesh: THREE.Mesh, _deps: EffectDeps): THREE.Material {
    const std = mat as THREE.MeshStandardMaterial;
    if (!std.isMeshStandardMaterial) {
      // Non-PBR material (e.g. a MeshMatcapMaterial) - render a dim flat color
      // so unsupported meshes don't confuse the visualization.
      return new THREE.MeshBasicMaterial({ color: 0x202020 });
    }
    const clone = std.clone();
    clone.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        NORMAL_OUTPUT,
      );
    };
    // Share one compiled program across all materials in this debug mode. Three
    // still keys on internal defines (USE_NORMALMAP etc.), so materials with
    // different feature sets still get distinct programs.
    clone.customProgramCacheKey = () => 'debug-normal';
    return clone;
  }
}
