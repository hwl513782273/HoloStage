import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';

// The standard post-lighting emissive add (tint x strength). Selected whenever an em atlas is
// present and the mesh is NOT an unlit additive core. Wires emissiveAddBase (owned by emissive).
export const emissiveAddBase: BodyCelFeature = {
  key: 'emissive_add_base',
  active: (d) => d.hasEmissive && !d.hasUnlitEmissive,
  fragment: withOps([
    {
      phase: 'em_add',
      code: 'color = emissiveAddBase(color, emSampleUv);',
    },
  ]),
};
