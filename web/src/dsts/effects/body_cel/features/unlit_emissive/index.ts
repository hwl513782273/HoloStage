import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';
import frag from './unlit_emissive.frag.glsl?raw';

// Unlit emissive-only additive core (fb_03/fb_04). Its colour-black mode is driven by the
// color_black key (which this permutation also triggers); this feature forwards the squared
// emissive alpha to the output. Independent of hasEmissive: with no em atlas, alpha is base.a.
export const unlitEmissive: BodyCelFeature = {
  key: 'unlit_emissive',
  active: (d) => d.hasUnlitEmissive,
  defines: () => ({ CHR_HAS_UNLIT_EMISSIVE: '' }),
  fragment: withOps(
    [
      // No screen door on the additive core: the emissive card's alpha is the SrcAlpha gate. The
      // comment op is a non-default at `coverage`, so it suppresses the core screen-door default.
      {
        phase: 'coverage',
        code: '// Additive core: no alpha-test; the emissive card alpha is the SrcAlpha gate.',
      },
      {
        phase: 'final_alpha',
        code: 'outAlpha = emissiveFinalAlphaUnlit(alpha);',
      },
    ],
    frag,
  ),
};
