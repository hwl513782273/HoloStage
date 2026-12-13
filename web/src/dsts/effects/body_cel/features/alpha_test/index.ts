import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';
import frag from './alpha_test.frag.glsl?raw';

// Ungated hard alpha-test discard. Runs in the coverage_pre stage after any flame coverage,
// back-to-back with (not instead of) the screen door. The uAlphaTest cutoff uniform is a base
// uniform (apply() sets it for every material), so this feature contributes only its define.
export const alphaTest: BodyCelFeature = {
  key: 'alpha_test',
  active: (d) => d.hasAlphaTest,
  defines: () => ({ CHR_HAS_ALPHA_TEST: '' }),
  fragment: withOps(
    [
      {
        phase: 'coverage_pre',
        code: 'alphaTestCoverage(alpha);',
      },
    ],
    frag,
  ),
};
