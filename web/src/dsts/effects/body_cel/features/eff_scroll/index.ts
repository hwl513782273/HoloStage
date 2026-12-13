import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getDstsUniform } from '@shaders/shaderRegistry';
import frag from './eff_scroll.frag.glsl?raw';

// Gallantmon (X) sword-energy scroll speed. 1.0 (native, no modifier) maps both layers onto the
// viewer's shared fire clock at the game's relative rate (RE: game clock advanced ~0.68-1.36 u/s).
const EFF_SCROLL_SPEED = 1.0;

// Gallantmon (X) sword energy: scroll the base $ColorSampler particle sprite on the diffuse UV.
export const effScroll: BodyCelFeature = {
  key: 'eff_scroll',
  active: (d) => d.hasEffScroll,
  defines: () => ({ CHR_HAS_EFF_SCROLL: '' }),
  uniforms: (ctx: FeatureContext) => {
    // Set1U is [0,0] for a static base; velocity negated for three's glTF flipY.
    const s1 = getDstsUniform(ctx.mat, 'ScrollSpeedSet1U');
    const vel: readonly number[] = s1 ?? [0, 0];
    return {
      uEffTime: ctx.deps.fireClock,
      uEffScroll: {
        value: new THREE.Vector2(-(vel[0] ?? 0), -(vel[1] ?? 0)).multiplyScalar(EFF_SCROLL_SPEED),
      },
    };
  },
  fragment: withOps([{ phase: 'uv_warp', code: 'uv = effScrollUv(uv);' }], frag),
};
