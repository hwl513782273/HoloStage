import type { BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';

// SkinnedMesh. No GLSL of its own - three's skin chunks ride the core spine's #includes under the
// USE_SKINNING define; this feature contributes only that define.
export const skinning: BodyCelFeature = {
  key: 'skinning',
  active: (d) => d.skinning,
  defines: () => ({ USE_SKINNING: '' }),
};
