import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getFlowOverlay, flowOverlayResolve } from './resolve';
import vert from './flow_overlay.vert.glsl?raw';
import frag from './flow_overlay.frag.glsl?raw';

// The wisp domain-warp stayed 1.0 on every body measured (meramon m[5].w, megidramon m[1020].x).
const FLOW_COMPOSITE_FLAME_WARP = 1.0;

// Flaming-skin body: boil (warp flesh + em by the chr_fNNn noise) + additive chr_f01 wisps. The
// warp offset is written into the core `chrFlowWarp` local so emissive_flow_warp can reuse it.
export const flowOverlay: BodyCelFeature = {
  key: 'flow_overlay',
  active: (d) => d.hasFlowOverlay,
  resolve: flowOverlayResolve,
  defines: () => ({ CHR_HAS_FLOW_OVERLAY: '', USE_UV1: '' }),
  uniforms: (ctx: FeatureContext) => {
    const fo = getFlowOverlay(ctx.mat)!;
    return {
      uFlowNoise: { value: fo.noiseTex },
      uFlowNoiseStrength: { value: fo.warpStrength },
      // Per-pane fire clock (reset to 0 on load so a paused-load golden is deterministic).
      uFlowTime: ctx.deps.fireClock,
      // Negate the scroll for three's glTF flipY (same as uFireScroll).
      uFlowScrollB: { value: new THREE.Vector2(-(fo.scrollB[0] ?? 0), -(fo.scrollB[1] ?? 0)) },
      // Flame-body toggle: 1 = boil on, 0 = clean lit skin (the mesh is never hidden).
      uFlowOverlayScale: { value: ctx.deps.flameBodyVisible ? 1 : 0 },
      // No flame atlas -> bind the noise as a harmless sampler + zero intensity.
      uFlowFlame: { value: fo.flameTex ?? fo.noiseTex },
      uFlowFlameIntensity: { value: fo.flameTex ? fo.flameIntensity : 0 },
      uFlowFlameWarp: { value: FLOW_COMPOSITE_FLAME_WARP },
    };
  },
  vertex: withOps([{ phase: 'pre_normal', code: 'flowOverlayVert();' }], vert),
  fragment: withOps(
    [
      // flowWarpUv's `out vec2 flowWarp` param also WRITES chrFlowWarp, which the emissive warp
      // reads later; the call site hides that direction.
      { phase: 'uv_warp', code: 'uv = flowWarpUv(uv, chrFlowWarp);' },
      { phase: 'post_sample', code: 'tex = flowWisps(tex);' },
    ],
    frag,
  ),
};
