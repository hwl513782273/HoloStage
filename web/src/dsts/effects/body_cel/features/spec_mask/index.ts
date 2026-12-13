import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import frag from './spec_mask.frag.glsl?raw';

// a01s spec-atlas rim mask (asm 777). Overrides the lit path's `rimMask = 1.0`. The rimMask
// local is dead on a non-lit mesh (coreLitShade is not called there), so no lit gate is needed.
export const specMask: BodyCelFeature = {
  key: 'spec_mask',
  active: (d) => d.hasSpecMask,
  defines: () => ({ CHR_HAS_SPEC_MASK: '' }),
  // a01s spec atlas; the .w lane is the rim mask. Shared per-model texture (deps.chrSpecMask).
  uniforms: (ctx: FeatureContext) => ({ uSpecMap: { value: ctx.deps.chrSpecMask } }),
  fragment: withOps([{ phase: 'rim_mask', code: 'float rimMask = specMaskRim();' }], frag),
};
