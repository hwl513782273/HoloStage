import type { BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';

// SH-ambient-only eff cards: the albedo-passthrough colour mode is driven by the color_albedo
// key (hasUnlit feeds modeAlbedo). This feature carries no GLSL - only its define / cache-key
// slot (step 4), the record that the mesh opted into the unlit mode.
export const unlit: BodyCelFeature = {
  key: 'unlit',
  active: (d) => d.hasUnlit,
  defines: () => ({ CHR_HAS_UNLIT: '' }),
};
