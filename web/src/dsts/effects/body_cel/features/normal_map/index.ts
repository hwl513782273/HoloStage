import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import vert from './normal_map.vert.glsl?raw';
import frag from './normal_map.frag.glsl?raw';

// a01n TBN normal-map perturbation (body / gem). The vert passes the world-space tangent; the
// frag perturbs the shading normal on the lit path. On a (synthetic) non-lit normal-mapped mesh
// the perturbed N is simply unused.
export const normalMap: BodyCelFeature = {
  key: 'normal_map',
  active: (d) => d.hasNormalMap,
  // USE_TANGENT -> three declares `attribute vec4 tangent;` + skins objectTangent.
  defines: () => ({ CHR_HAS_NORMAL_MAP: '', USE_TANGENT: '' }),
  uniforms: (ctx: FeatureContext) => {
    const normalMapTex = (ctx.mat as { normalMap?: THREE.Texture | null }).normalMap ?? null;
    const normalScale = (ctx.mat as { normalScale?: THREE.Vector2 }).normalScale;
    return {
      uNormalMap: { value: normalMapTex },
      // glTF normalScale (default (1,1)); cloned so a future editor knob can't mutate the loaded
      // material's own value. The exact cb0 bump scale is a v1.5 refinement.
      uNormalScale: { value: normalScale ? normalScale.clone() : new THREE.Vector2(1, 1) },
    };
  },
  vertex: withOps(
    [
      {
        phase: 'tangent_obj',
        code: 'vec3 objectTangent = normalMapTangent();',
      },
      {
        phase: 'tangent_world',
        code: 'normalMapWorldTangent(objectTangent);',
      },
    ],
    vert,
  ),
  fragment: withOps(
    [
      { phase: 'normal_sample', code: 'vec3 mapN = normalMapSample();' },
      { phase: 'shading_normal', code: 'N = normalMapPerturb(N, mapN);' },
    ],
    frag,
  ),
};
