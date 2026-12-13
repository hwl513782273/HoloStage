// wing_scroll load-time input - loads the per-material data the chr-cel wing path needs to
// composite GraceNovamon's two scrolling `chr604a04em` overlays (the "scrolling squares") on top of
// the wing's base body atlas. See notes/gracenovamon-re.md for the full RE (draw 547).
//
// The wing binds ONE overlay atlas (`chr604a04em`) on BOTH `OverlayNormalSampler` and
// `OverlayColorSampler3` (same glTF texture index), sampled TWICE at two independent scroll
// velocities (`ScrollSpeedSet2U` / `ScrollSpeedSet3U`), each additively weighted by its own alpha x
// `OverlayStrength3`. GLTFLoader wires neither slot to a standard channel, so this pulls the atlas at
// load and stashes a WingScroll payload on `material.userData.dstsWingScroll` for ChrCelEffect
// (getWingScroll). The base body (`a02`) is the glTF baseColor and the cyan `a02em` is the glTF
// emissive - both already handled by CHR_HAS_MAP / CHR_HAS_EMISSIVE; this only adds the animated
// overlay layers.

import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getDstsRenderState, getDstsTextureIndex, getDstsUniform } from '@shaders/shaderRegistry';
import type { FeatureResolve } from '@shaders/effects/body_cel/pipeline.defines';
import { vec2Uniform } from '@shaders/effects/body_cel/resolveFeatures';

/** Per-material scrolling wing overlay, stashed on
 *  `material.userData.dstsWingScroll` for the chr-cel wing path. `tex` is the
 *  `chr604a04em` overlay atlas; `scroll1`/`scroll2` are the two independent scroll
 *  velocities; `strength` scales each layer's own alpha as its additive weight. */
export interface WingScroll {
  readonly tex: THREE.Texture;
  readonly scroll1: readonly [number, number];
  readonly scroll2: readonly [number, number];
  readonly strength: number;
}

/** Read the wing-scroll payload the resolve harness stashed, or null. */
export function getWingScroll(mat: THREE.Material): WingScroll | null {
  return (mat.userData?.dstsWingScroll as WingScroll | undefined) ?? null;
}

export const wingScrollResolve: FeatureResolve = {
  // Granted by the baked wing_scroll module. Preserves the retired
  // wantsFeature(mat, 'wingScroll') grant.
  gate: (mat) => getDstsRenderState(mat)?.shader_behavior?.includes('wing_scroll') ?? false,
  stashKey: 'dstsWingScroll',
  pull: async (mat, gltf: GLTF): Promise<WingScroll | null> => {
    const idx = getDstsTextureIndex(mat, 'OverlayNormalSampler');
    if (idx === null) return null;
    const tex = (await gltf.parser.getDependency('texture', idx)) as THREE.Texture;
    if (!tex) return null;
    // Color overlay atlas (sRGB); scrolls, so it must wrap.
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;

    // The two independent scroll velocities (RE draw 547: TEXCOORD5.xy / .zw).
    const scroll1 = vec2Uniform(mat, 'ScrollSpeedSet2U', [-0.04, 0.01]);
    const scroll2 = vec2Uniform(mat, 'ScrollSpeedSet3U', [0.05, -0.1]);
    // Per-layer additive weight (cb0.m[3]); the wing carries one OverlayStrength3.
    const strength = getDstsUniform(mat, 'OverlayStrength3')?.[0] ?? 0.5;

    return { tex, scroll1, scroll2, strength } satisfies WingScroll;
  },
};
