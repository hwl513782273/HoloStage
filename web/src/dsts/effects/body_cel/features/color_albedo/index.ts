import {
  modeAlbedo,
  withOps,
  type BodyCelFeature,
} from '@shaders/effects/body_cel/pipeline.defines';

// Colour-mode key: pass albedo through unlit (uv_distort fire / unlit eff cards). Replaces the
// lit-default `//@color`. Only active when NOT modeBlack, so it never co-emits with color_black.
export const colorAlbedo: BodyCelFeature = {
  key: 'color_albedo',
  active: (d) => modeAlbedo(d),
  fragment: withOps([
    {
      phase: 'color',
      code: 'vec3 color = coreColorAlbedo(albedo);',
    },
  ]),
};
