import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getDstsUniform } from '@shaders/shaderRegistry';
import vert from './map.vert.glsl?raw';
import frag from './map.frag.glsl?raw';

/** three declares uv1/uv2 only under USE_UVx; `uv` is always present. */
function uvAttrDefine(channel: 0 | 1 | 2): Record<string, string> {
  if (channel === 1) return { USE_UV1: '' };
  if (channel === 2) return { USE_UV2: '' };
  return {};
}

// Diffuse baseColor map. Routes the diffuse UV by the map's own channel (CHR_MAP_UV_ATTR) with
// its offset/repeat, and samples it; map-less meshes keep the core `tex = vec4(1.0)` default.
export const map: BodyCelFeature = {
  key: 'map',
  active: (d) => d.hasMap,
  defines: (d) => ({
    CHR_HAS_MAP: '',
    CHR_MAP_UV_ATTR: d.mapChannel === 2 ? 'uv2' : d.mapChannel === 1 ? 'uv1' : 'uv',
    ...uvAttrDefine(d.mapChannel),
  }),
  uniforms: (ctx: FeatureContext) => {
    const { mat, d } = ctx;
    const tex = (mat as { map?: THREE.Texture | null }).map ?? null;
    const u: Record<string, THREE.IUniform> = { uMap: { value: tex } };
    // Gallantmon (X) eff base particle is a vertical ramp whose UV0 V-range crosses 0; REPEAT
    // would wrap the opaque end back into the tip as a rotating seam ring. Clamp V (U stays
    // REPEAT for the hilt tiling). See project_gallantmon_x_hilt_effect_re.
    if (d.hasEffMask && tex && tex.wrapT !== THREE.ClampToEdgeWrapping) {
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
    }
    // Alias the texture's own offset/repeat Vector2s so EyeOverlayScrollEffect's live mutation
    // walks the expression atlas without a material rebuild (identity on the plain body diffuse).
    if (tex) {
      u.uMapOffset = { value: tex.offset };
      u.uMapRepeat = { value: tex.repeat };
    }
    // ScaleSet1U scales UV0 before the offset (chr805's 8x8 flipbook cards read a sub-rect). Own
    // the Vector2 rather than aliasing tex.repeat - one atlas backs many materials.
    const scale = getDstsUniform(mat, 'ScaleSet1U');
    if (scale && scale.length >= 2) u.uMapRepeat = { value: new THREE.Vector2(scale[0], scale[1]) };
    return u;
  },
  vertex: withOps(
    [
      {
        phase: 'uv',
        code: 'vec2 chrMapUv = CHR_MAP_UV_ATTR;\nvChrUv = chrMapUv * uMapRepeat + uMapOffset;',
      },
    ],
    vert,
  ),
  fragment: withOps([{ phase: 'sample', code: 'vec4 tex = coreSampleBase(uv);' }], frag),
};
