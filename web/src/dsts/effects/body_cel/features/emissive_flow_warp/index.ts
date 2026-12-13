import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';

// Flaming-skin bodies that ALSO carry an em atlas ride the boil warp on the emissive UV so the
// glow churns with the flesh. No GLSL of its own - it only wires emissiveFlowWarp (owned by the
// emissive feature, always present when this is active) onto the emSampleUv local.
export const emissiveFlowWarp: BodyCelFeature = {
  key: 'emissive_flow_warp',
  active: (d) => d.hasEmissive && d.hasFlowOverlay,
  fragment: withOps([
    {
      phase: 'em_warp',
      code: 'emSampleUv = emissiveFlowWarp(emSampleUv, chrFlowWarp);',
    },
  ]),
};
