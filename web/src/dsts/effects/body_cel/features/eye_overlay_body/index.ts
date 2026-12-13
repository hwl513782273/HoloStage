import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';
import { getEyeOverlayBody } from '@shaders/textures/eyeOverlayBake';
import frag from './eye_overlay_body.frag.glsl?raw';
import normalFrag from './eye_overlay_body_normal.frag.glsl?raw';

// Blends the baked eye-overlay composite over the body atlas on UV0, by the coverage the bake
// stores in its alpha. The bake stashes the exact body atlases it composited with.
export const eyeOverlayBody: BodyCelFeature = {
  key: 'eye_overlay_body',
  active: (d) => d.hasEyeOverlayBody && d.hasMap,
  uniforms: (ctx) => ({ uEyeBodyMap: { value: getEyeOverlayBody(ctx.mat)?.map ?? null } }),
  fragment: withOps([{ phase: 'post_sample', code: 'tex = eyeOverlayOverBody(tex);' }], frag),
};

// The same blend for the normal map: runs between the normal map's sample and its perturbation.
export const eyeOverlayBodyNormal: BodyCelFeature = {
  key: 'eye_overlay_body_normal',
  active: (d) => d.hasEyeOverlayBodyNormal && d.hasNormalMap,
  uniforms: (ctx) => ({
    uEyeBodyNormalMap: { value: getEyeOverlayBody(ctx.mat)?.normalMap ?? null },
  }),
  fragment: withOps(
    [{ phase: 'normal_sample', code: 'mapN = eyeOverlayBodyNormal(mapN);' }],
    normalFrag,
  ),
};
