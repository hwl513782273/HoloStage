import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getDstsAlbedoSampler, getDstsUniform } from '@shaders/shaderRegistry';
import vert from './uv_distort.vert.glsl?raw';
import frag from './uv_distort.frag.glsl?raw';

// Noise-distortion (fire flame-boil) diffuse-UV warp strength (fragment cb0, ~0.8).
const FIRE_DISTORT = 0.8;

// Eff-fire flame-boil. Warps the diffuse UV, replaces the coverage with the fire screen door
// (feeding the emissive alpha via chrEmAlpha), and overrides the output alpha. Colour is albedo-
// passthrough via the color_albedo key (hasUvDistort feeds modeAlbedo).
export const uvDistort: BodyCelFeature = {
  key: 'uv_distort',
  active: (d) => d.hasUvDistort,
  defines: () => ({ CHR_HAS_UV_DISTORT: '', USE_UV1: '' }),
  uniforms: (ctx: FeatureContext) => {
    const { mat, deps } = ctx;
    // The flow-noise (normalMap slot) tiles continuously -> REPEAT.
    const normalMap = (mat as { normalMap?: THREE.Texture | null }).normalMap ?? null;
    normalMap!.wrapS = THREE.RepeatWrapping;
    normalMap!.wrapT = THREE.RepeatWrapping;
    normalMap!.needsUpdate = true;
    // The flame diffuse is a centered decal that must CLAMP (its card corners wrap opaque flame
    // back in), EXCEPT the tiling fireball shell/ring (sampler repeat+repeat) which stays REPEAT.
    const tex = (mat as { map?: THREE.Texture | null }).map ?? null;
    const sampler = getDstsAlbedoSampler(mat);
    const wrapRepeat = sampler?.wrap_u === 'repeat' && sampler?.wrap_v === 'repeat';
    const wrapMode = wrapRepeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    if (tex && (tex.wrapS !== wrapMode || tex.wrapT !== wrapMode)) {
      tex.wrapS = wrapMode;
      tex.wrapT = wrapMode;
      tex.needsUpdate = true;
    }
    // Negate the scroll (the game VP's `1 - v` origin flip, inverted by three's glTF flipY).
    const fireScroll = getDstsUniform(mat, 'ScrollSpeedSet2U');
    return {
      uFireNoise: { value: normalMap },
      uFireTime: deps.fireClock,
      uFireScroll: {
        value: new THREE.Vector2(-(fireScroll![0] ?? 0), -(fireScroll![1] ?? 0)),
      },
      uFireDistort: { value: FIRE_DISTORT },
      // Layer B (opaque lit core); FireCompositeEffect clones this to Layer A with uFireBlend = 1.
      uFireBlend: { value: 0 },
    };
  },
  vertex: withOps([{ phase: 'pre_normal', code: 'fireVert();' }], vert),
  fragment: withOps(
    [
      { phase: 'uv_warp', code: 'uv = fireWarpUv(uv);' },
      {
        phase: 'coverage',
        code: 'fireAlpha = fireCoverage(alpha, chrEmAlpha);',
      },
      {
        phase: 'final_alpha',
        code: 'outAlpha = fireFinalAlpha(fireAlpha);',
      },
    ],
    frag,
  ),
};
