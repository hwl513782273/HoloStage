import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';
import frag from './eff_screen_door.frag.glsl?raw';

// Gallantmon (X) sword energy: binary Bayer/17 stipple of the output alpha (coverage = particle
// alpha x emissive alpha, folded in via chrEmAlpha).
export const effScreenDoor: BodyCelFeature = {
  key: 'eff_screen_door',
  active: (d) => d.hasEffScreenDoor,
  defines: () => ({ CHR_HAS_EFF_SCREEN_DOOR: '' }),
  fragment: withOps(
    [
      {
        phase: 'eff_screen_door',
        code: 'alpha = effScreenDoor(alpha, chrEmAlpha);',
      },
    ],
    frag,
  ),
};
