import {
  modeBlack,
  withOps,
  type BodyCelFeature,
} from '@shaders/effects/body_cel/pipeline.defines';

// Colour-mode key: start the colour black (unlit_emissive / flat_emissive_only / flame). Replaces
// the lit-default `//@color`. modeBlack wins over modeAlbedo, so these never co-emit.
export const colorBlack: BodyCelFeature = {
  key: 'color_black',
  active: (d) => modeBlack(d),
  fragment: withOps([{ phase: 'color', code: 'vec3 color = coreColorBlack();' }]),
};
