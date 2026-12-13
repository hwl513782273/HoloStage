import * as THREE from 'three';
import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import { getDstsUniform } from '@shaders/shaderRegistry';
import vert from './galaxy_stars.vert.glsl?raw';
import frag from './galaxy_stars.frag.glsl?raw';

// Galaxy portal (GraceNovamon). SCALE tiles the star map across NDC; SCROLL is the fallback
// screen-space scroll when the material carries no ScrollSpeedSet2U. Tuning levers - Nuffle's.
const GALAXY_STAR_SCALE = 2.0;
const GALAXY_STAR_SCROLL: readonly [number, number] = [0.004, 0.005];

// GraceNovamon galaxy portal: screen-space (NDC) star UV override + slow scroll. The vert writes
// the NDC varying after the MVP spine; the frag overrides the diffuse sample UV. Needs the map.
export const galaxyStars: BodyCelFeature = {
  key: 'galaxy_stars',
  active: (d) => d.hasGalaxyStars,
  defines: () => ({ CHR_HAS_GALAXY_STARS: '' }),
  uniforms: (ctx: FeatureContext) => {
    const { mat, deps } = ctx;
    // Sample the star map with REPEAT wrap so the starfield tiles across the view.
    const tex = (mat as { map?: THREE.Texture | null }).map ?? null;
    tex!.wrapS = THREE.RepeatWrapping;
    tex!.wrapT = THREE.RepeatWrapping;
    tex!.needsUpdate = true;
    const fireScroll = getDstsUniform(mat, 'ScrollSpeedSet2U');
    const s0 = fireScroll?.[0] ?? GALAXY_STAR_SCROLL[0];
    const s1 = fireScroll?.[1] ?? GALAXY_STAR_SCROLL[1];
    return {
      uStarTime: deps.fireClock,
      uStarScroll: { value: new THREE.Vector2(-s0, -s1) },
      uStarScale: { value: GALAXY_STAR_SCALE },
    };
  },
  vertex: withOps([{ phase: 'post_spine', code: 'galaxyStarVert();' }], vert),
  // Screen-space: ignores the incoming uv and overwrites it (no read).
  fragment: withOps([{ phase: 'uv_warp', code: 'uv = galaxyStarUv();' }], frag),
};
