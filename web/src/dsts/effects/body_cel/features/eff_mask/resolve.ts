// eff_mask load-time input - Gallantmon (X Antibody) sword-energy dissolve mask.
//
// The eff meshes bind a `ScratchBorder` mask atlas (chr358eff01m for center_pt,
// chr358eff02m for the aura) that GLTFLoader wires to no standard channel. The eff
// fp's cover/dissolve branch (gated on cb0[28].y > 0.5, GPU-confirmed LIVE at rest -
// renderdoc gallantmon-x_quiet-a eids 558/574 read ~2.85/2.93) samples this mask and
// discards below a threshold, breaking the base $ColorSampler particle's OPAQUE base
// into the grainy/spiky energy shape. Without it the tiled particle's opaque band reads
// as solid cyan rings around the aura cone. This pulls the orphaned mask at load and
// stashes it for the chr-cel path, which multiplies its luminance into the coverage - a
// soft take on the game's hard dissolve discard. See project_gallantmon_x_hilt_effect_re.

import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getDstsRenderState, getDstsTextureIndex } from '@shaders/shaderRegistry';
import type { FeatureResolve } from '@shaders/effects/body_cel/pipeline.defines';

/** Per-material dissolve mask, stashed on `material.userData.dstsEffMask` for the
 *  chr-cel path. `tex` is the `ScratchBorder` mask atlas (grayscale - shape is in
 *  the RGB luminance, its alpha is opaque). */
export interface EffMask {
  readonly tex: THREE.Texture;
}

/** Read the eff-mask payload the resolve harness stashed, or null. */
export function getEffMask(mat: THREE.Material): EffMask | null {
  return (mat.userData?.dstsEffMask as EffMask | undefined) ?? null;
}

export const effMaskResolve: FeatureResolve = {
  // Granted by the baked eff_mask module. Preserves the retired
  // wantsFeature(mat, 'effMask') grant. Self-gates on the slot: a mask-less eff mesh
  // resolves nothing and stays coverage = base alpha only.
  gate: (mat) => getDstsRenderState(mat)?.shader_behavior?.includes('eff_mask') ?? false,
  stashKey: 'dstsEffMask',
  pull: async (mat, gltf: GLTF): Promise<EffMask | null> => {
    const idx = getDstsTextureIndex(mat, 'ScratchBorder');
    if (idx === null) return null; // mask-less eff mesh: base-alpha coverage only
    const tex = (await gltf.parser.getDependency('texture', idx)) as THREE.Texture;
    if (!tex) return null;
    // The mask rides the same scrolling base UV, so it must tile.
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return { tex } satisfies EffMask;
  },
};
