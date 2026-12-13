import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';

// MachGaogamon jet-vent white-hot core. MIX lerps the material hue toward white; GAIN is the HDR
// brightness multiplier that pushes the core past 1.0 so `base + bloom` clamps white while the
// halo keeps the cool blue. Tuning approximation of the game's emergent bloom - Nuffle's to taste.
const VENT_WHITE_HOT_MIX = 0.6;
const VENT_WHITE_HOT_GAIN = 2.2;

// MachGaogamon jet vents / blackshadow eye: the flat constant is the ONLY colour (albedo dropped
// via the color_black mode key). Same flat add as flat_emissive; differs in its define + the
// uEmissive it supplies (explicit colour / white-hot / faithful EmissiveIntensity x Sampler).
export const flatEmissiveOnly: BodyCelFeature = {
  key: 'flat_emissive_only',
  active: (d) => d.hasFlatEmissiveOnly,
  defines: () => ({ CHR_HAS_FLAT_EMISSIVE_ONLY: '' }),
  uniforms: (ctx: FeatureContext) => {
    const { ov, fireEmTint, fireEmStrength } = ctx;
    if (ov?.flat_emissive_color) {
      // Explicit flat energy-core colour (parallelmon core02): a runtime cb0 constant we measured.
      return {
        uEmissive: { value: new THREE.Color().fromArray([...ov.flat_emissive_color]) },
        uEmissiveStrength: { value: 1 },
      };
    }
    if (ov?.viewer_hints?.white_hot) {
      // White-hot core (MachGaogamon jet vents): lift the hue toward white + drive it HDR-bright so
      // base + bloom clamps to a white core while the halo keeps the cool blue jet character.
      const hue = new THREE.Color().fromArray(fireEmTint ?? [0, 0.154, 1]);
      const whiteHot = hue.clone().lerp(new THREE.Color(1, 1, 1), VENT_WHITE_HOT_MIX);
      return {
        uEmissive: { value: whiteHot },
        uEmissiveStrength: { value: (fireEmStrength ?? 1) * VENT_WHITE_HOT_GAIN },
      };
    }
    // Faithful flat emissive-only: the mesh's authored constant is its ONLY colour (blackshadow's
    // eye: (0.569,0.099,0) x 10 driven far into HDR so the bloom self-proxy flares it).
    return {
      uEmissive: { value: new THREE.Color().fromArray(fireEmTint ?? [1, 1, 1]) },
      uEmissiveStrength: { value: fireEmStrength ?? 1 },
    };
  },
  fragment: withOps([
    {
      phase: 'flat_add',
      code: 'color = flatEmissiveAdd(color);',
    },
  ]),
};
