import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getDstsUniform } from '@shaders/shaderRegistry';
import { getOverlayLayers, bodyOverlayResolve } from './resolve';
import vert from './body_overlay.vert.glsl?raw';
import frag from './body_overlay.frag.glsl?raw';

// Body-decal overlay layer 2 (UV1): composited over the base diffuse at add-or-lerp (uniform).
export const bodyOverlay: BodyCelFeature = {
  key: 'body_overlay',
  active: (d) => d.hasBodyOverlay,
  resolve: bodyOverlayResolve,
  defines: () => ({ CHR_HAS_BODY_OVERLAY: '', USE_UV1: '' }),
  uniforms: (ctx: FeatureContext) => {
    const { mat, deps, d } = ctx;
    const overlayLayer = getOverlayLayers(mat).find((L) => L.uvChannel === 1) ?? null;
    // Scroll: the UV1 layer rides uv1 + frac(time*Set2U) (a slow "moving light"). A two-scroll
    // material (ScrollSpeedSet3U present) belongs to the wingScroll family and stays STATIC here.
    const s2 = getDstsUniform(mat, 'ScrollSpeedSet2U');
    const twoScroll = getDstsUniform(mat, 'ScrollSpeedSet3U') != null;
    const v: readonly number[] = !twoScroll && s2 ? s2 : [0, 0];
    return {
      uBodyOverlay: { value: overlayLayer!.tex },
      uOverlayStrength: { value: overlayLayer!.strength },
      uOverlayTime: deps.fireClock,
      // Velocity negated for three's glTF flipY (as wingScroll/eff do).
      uOverlayScroll: { value: new THREE.Vector2(-(v[0] ?? 0), -(v[1] ?? 0)) },
      // Combine mode, per-program (baked overlay_add): 1 = lerp (mix), 0 = additive. Uniform so
      // add/lerp share ONE compiled program (was a define axis).
      uOverlayLerp: { value: d.overlayAdd ? 0.0 : 1.0 },
    };
  },
  vertex: withOps([{ phase: 'pre_normal', code: 'overlayVert();' }], vert),
  fragment: withOps(
    [
      {
        phase: 'tex_composite',
        code: 'tex = overlayComposite(tex);',
      },
    ],
    frag,
  ),
};
