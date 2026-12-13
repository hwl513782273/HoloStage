import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getDstsUniform } from '@shaders/shaderRegistry';
import { getEffMask, effMaskResolve } from './resolve';
import vert from './eff_mask.vert.glsl?raw';
import frag from './eff_mask.frag.glsl?raw';

// Matches eff_scroll: both layers ride the shared fire clock at the game's relative rate.
const EFF_SCROLL_SPEED = 1.0;
// Default dissolve cutoff (aura_b02). Each eff mesh runs its OWN cutoff in cb0, supplied per-recipe
// via ov.eff_mask_threshold; this is the fallback. RE: gallantmon-x_quiet-a eid 558.
const EFF_MASK_THRESHOLD = 0.711;

// Gallantmon (X) sword energy: ScratchBorder dissolve mask on UV1, hard-discarding the spark tips.
export const effMask: BodyCelFeature = {
  key: 'eff_mask',
  active: (d) => d.hasEffMask,
  resolve: effMaskResolve,
  defines: () => ({ CHR_HAS_EFF_MASK: '', USE_UV1: '' }),
  uniforms: (ctx: FeatureContext) => {
    const { mat, deps, ov } = ctx;
    const mask = getEffMask(mat)!;
    // The mask rides UV1 scrolled INDEPENDENTLY at Set2U; velocity negated for three's flipY.
    const s2 = getDstsUniform(mat, 'ScrollSpeedSet2U');
    const mvel: readonly number[] = s2 ?? [0, 0];
    return {
      uEffMask: { value: mask.tex },
      uEffMaskThreshold: { value: ov?.eff_mask_threshold ?? EFF_MASK_THRESHOLD },
      uEffMaskTime: deps.fireClock,
      uEffMaskScroll: {
        value: new THREE.Vector2(-(mvel[0] ?? 0), -(mvel[1] ?? 0)).multiplyScalar(EFF_SCROLL_SPEED),
      },
    };
  },
  vertex: withOps([{ phase: 'pre_normal', code: 'effMaskVert();' }], vert),
  fragment: withOps([{ phase: 'post_sample', code: 'effMaskDiscard();' }], frag),
};
