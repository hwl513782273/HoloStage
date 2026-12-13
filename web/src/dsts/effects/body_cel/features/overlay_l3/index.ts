import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getOverlayLayers } from '@shaders/effects/body_cel/features/body_overlay/resolve';
import frag from './overlay_l3.frag.glsl?raw';

// Second body-decal layer (engine layer 3), on the diffuse UV, composited after layer 2.
export const overlayL3: BodyCelFeature = {
  key: 'overlay_l3',
  active: (d) => d.hasOverlayL3,
  defines: () => ({ CHR_HAS_OVERLAY_L3: '' }),
  uniforms: (ctx: FeatureContext) => {
    const overlayLayer2 = getOverlayLayers(ctx.mat).find((L) => L.uvChannel === 0) ?? null;
    return {
      uOverlayL3: { value: overlayLayer2!.tex },
      uOverlayL3Strength: { value: overlayLayer2!.strength },
      uOverlayL3Lerp: { value: ctx.d.overlayL3Add ? 0.0 : 1.0 },
    };
  },
  fragment: withOps(
    [
      {
        phase: 'tex_composite',
        code: 'tex = overlayCompositeL3(tex);',
      },
    ],
    frag,
  ),
};
