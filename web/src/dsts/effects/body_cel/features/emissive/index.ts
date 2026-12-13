import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import vert from './emissive.vert.glsl?raw';
import frag from './emissive.frag.glsl?raw';

/** three declares uv1/uv2 only under USE_UVx; `uv` is always present. */
function uvAttrDefine(channel: 0 | 1 | 2): Record<string, string> {
  if (channel === 1) return { USE_UV1: '' };
  if (channel === 2) return { USE_UV2: '' };
  return {};
}

// em atlas (LightPixelProj -> emissiveMap). Routes vEmUv in the vert, samples the emissive alpha
// into the coverage term (chrEmAlpha), and opens the emSampleUv local; the per-material ADD is
// chosen by the emissive_add_base / emissive_add_unlit keys. uEmissive/uEmissiveStrength are
// declared in core (shared with the flat-emissive features).
export const emissive: BodyCelFeature = {
  key: 'emissive',
  active: (d) => d.hasEmissive,
  defines: (d) => ({
    CHR_HAS_EMISSIVE: '',
    CHR_EM_UV_ATTR: d.emMapChannel === 2 ? 'uv2' : d.emMapChannel === 1 ? 'uv1' : 'uv',
    ...uvAttrDefine(d.emMapChannel),
  }),
  uniforms: (ctx: FeatureContext) => {
    const { mat, fireEmTint, fireEmStrength } = ctx;
    const emissiveMap = (mat as { emissiveMap?: THREE.Texture | null }).emissiveMap ?? null;
    const emissive = (mat as { emissive?: THREE.Color }).emissive ?? null;
    const emissiveIntensity = (mat as { emissiveIntensity?: number }).emissiveIntensity ?? 0;
    return {
      // em atlas (sRGB from GLTFLoader); tint is already linear.
      uEmissiveMap: { value: emissiveMap },
      // Fire meshes use the DSTS EmissiveIntensity/EmissiveSampler; every other emissive mesh keeps
      // its glTF emissive.
      uEmissive: {
        value: fireEmTint ? new THREE.Color().fromArray(fireEmTint) : emissive!.clone(),
      },
      uEmissiveStrength: { value: fireEmStrength ?? emissiveIntensity },
      // Offset/repeat ALIAS the em texture's own Vector2s (EyeOverlayScrollEffect mutates them in
      // place to walk the expression row; the bloom proxy samples the same live offset).
      uEmOffset: { value: emissiveMap!.offset },
      uEmRepeat: { value: emissiveMap!.repeat },
    };
  },
  vertex: withOps([{ phase: 'pre_spine', code: 'emissiveVert();' }], vert),
  fragment: withOps(
    [
      {
        phase: 'em_alpha',
        code: 'chrEmAlpha = texture2D(uEmissiveMap, vEmUv).a;',
      },
      { phase: 'em_uv', code: 'vec2 emSampleUv = vEmUv;' },
    ],
    frag,
  ),
};
