import type * as THREE from 'three';
import {
  litPath,
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import frag from './env_reflect.frag.glsl?raw';

// chr_env cube reflection (gem bucket). Composited over the lit colour; lit-gated so it
// never folds into a black/albedo colour.
export const envReflect: BodyCelFeature = {
  key: 'env_reflect',
  active: (d) => d.hasEnvReflect && litPath(d),
  defines: () => ({ CHR_HAS_ENV_REFLECT: '' }),
  uniforms: (ctx: FeatureContext) => {
    const metalnessMap = (ctx.mat as { metalnessMap?: THREE.Texture | null }).metalnessMap ?? null;
    return {
      uEnvCube: { value: ctx.deps.envCube },
      uReflectMask: { value: metalnessMap },
      // Reflection-layer scale (cb0[1071].x) + hard-light mix strength (cb0[1020].y); both
      // captured at 1.0 on the Solarmon body draw.
      uReflectIntensity: { value: 1.0 },
      uReflectStrength: { value: 1.0 },
    };
  },
  fragment: withOps(
    [
      {
        phase: 'color_post',
        code: 'color = envReflect(color);',
      },
    ],
    frag,
  ),
};
