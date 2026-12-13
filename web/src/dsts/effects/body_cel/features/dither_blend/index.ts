import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';

// Eff cards that run the ordered dither AND blend the survivors: force the screen door on (their
// gate is not the usual "cover surfaces only" one). No GLSL - just flips the main() ditherOn flag.
export const ditherBlend: BodyCelFeature = {
  key: 'dither_blend',
  active: (d) => d.hasDitherBlend,
  defines: () => ({ CHR_HAS_DITHER_BLEND: '' }),
  fragment: withOps([{ phase: 'dither_force', code: 'ditherOn = true;' }]),
};
