import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';

// Eff-card flat constant emissive: a tint x strength add (no atlas) over the card's colour.
// flatEmissiveAdd lives in core. When the card ALSO binds an em atlas (hasEmissive), the emissive
// feature owns uEmissive; this only supplies it for the no-atlas case (the faithful eff-card add).
export const flatEmissive: BodyCelFeature = {
  key: 'flat_emissive',
  active: (d) => d.hasFlatEmissive,
  defines: () => ({ CHR_HAS_FLAT_EMISSIVE: '' }),
  uniforms: (ctx: FeatureContext): Record<string, THREE.IUniform> => {
    // When the card ALSO binds an em atlas, the emissive feature owns uEmissive.
    if (ctx.d.hasEmissive) return {};
    // The payload's EmissiveIntensity is the rgb, EmissiveSampler the scalar (the extractor's
    // names are swapped vs the shader RDEF's EmissiveColor/EmissiveIntensity).
    return {
      uEmissive: { value: new THREE.Color().fromArray(ctx.fireEmTint ?? [1, 1, 1]) },
      uEmissiveStrength: { value: ctx.fireEmStrength ?? 1 },
    };
  },
  fragment: withOps([
    {
      phase: 'flat_add',
      code: 'color = flatEmissiveAdd(color);',
    },
  ]),
};
