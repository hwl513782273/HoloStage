import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';

// The unlit additive-core emissive add (fb_03/fb_04): full-brightness core, writes the squared
// alpha into `alpha`. Selected when an em atlas is present AND the mesh is an unlit core. Wires
// emissiveAddUnlit (owned by emissive); the final-alpha forwarding is owned by unlit_emissive.
export const emissiveAddUnlit: BodyCelFeature = {
  key: 'emissive_add_unlit',
  active: (d) => d.hasEmissive && d.hasUnlitEmissive,
  fragment: withOps([
    {
      phase: 'em_add',
      code: 'color = emissiveAddUnlit(color, emSampleUv, alpha);',
    },
  ]),
};
