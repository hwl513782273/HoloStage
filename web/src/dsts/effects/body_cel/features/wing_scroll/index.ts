import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getWingScroll, wingScrollResolve } from './resolve';
import frag from './wing_scroll.frag.glsl?raw';

// Wing overlay (chr604a04em) tiling: the two scrolling overlay layers repeat this many times
// across the wing UV (higher = squares nearer native). Tuning lever - Nuffle's to taste.
const WING_OVERLAY_TILE = 3.0;

// GraceNovamon wing: two additive scrolling chr604a04em overlays over the base atlas.
export const wingScroll: BodyCelFeature = {
  key: 'wing_scroll',
  active: (d) => d.hasWingScroll,
  resolve: wingScrollResolve,
  defines: () => ({ CHR_HAS_WING_SCROLL: '' }),
  uniforms: (ctx: FeatureContext) => {
    const ws = getWingScroll(ctx.mat)!;
    // Scroll velocities negated for three's glTF flipY (same as the other scroll layers).
    return {
      uWingOverlay: { value: ws.tex },
      uWingTime: ctx.deps.fireClock,
      uWingScroll1: { value: new THREE.Vector2(-(ws.scroll1[0] ?? 0), -(ws.scroll1[1] ?? 0)) },
      uWingScroll2: { value: new THREE.Vector2(-(ws.scroll2[0] ?? 0), -(ws.scroll2[1] ?? 0)) },
      uWingStrength: { value: ws.strength },
      uWingTile: { value: WING_OVERLAY_TILE },
    };
  },
  fragment: withOps(
    [
      {
        phase: 'tex_composite',
        code: 'tex = wingScrollComposite(tex);',
      },
    ],
    frag,
  ),
};
