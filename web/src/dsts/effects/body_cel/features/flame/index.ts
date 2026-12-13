import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getDstsUniform } from '@shaders/shaderRegistry';
import frag from './flame.frag.glsl?raw';

// MachGaogamon jet-flame mask vertical scroll velocity (UV/sec). Tuning approximation of the
// game's OffsetSet1U animated-uniform track (not yet exported) - the flame licks upward.
const FLAME_MASK_SCROLL = 0.6;

// MachGaogamon jet flame: scrolling mask-alpha shape + reverse-fresnel coverage. Colour is the
// emissive gradient alone (color_black via modeBlack); the mask/gradient textures ride the
// map/emissive features. Pairs with dither_blend.
export const flame: BodyCelFeature = {
  key: 'flame',
  active: (d) => d.hasFlame,
  defines: () => ({ CHR_HAS_FLAME: '' }),
  uniforms: (ctx: FeatureContext) => ({
    uFlameTime: ctx.deps.fireClock,
    uFlameScroll: { value: FLAME_MASK_SCROLL },
    // Reverse-fresnel curve params (fp cb0[3].x/.y); fall back to the e_505 capture values.
    uFlameFresnelSub: { value: getDstsUniform(ctx.mat, 'ReverseFresnelSub')?.[0] ?? 5 },
    uFlameFresnelRange: { value: getDstsUniform(ctx.mat, 'ReverseFresnelRange')?.[0] ?? 10 },
  }),
  fragment: withOps(
    [
      { phase: 'uv_warp', code: 'uv = flameWarpUv(uv);' },
      {
        phase: 'coverage_pre',
        code: 'alpha = flameCoverage(alpha);',
      },
    ],
    frag,
  ),
};
