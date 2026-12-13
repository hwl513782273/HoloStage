// body_overlay load-time input: pull the DSTS overlay atlases off the orphaned Overlay*Sampler
// slots (GLTFLoader wires only baseColor+normal) and stash them on material.userData for the chr-cel
// body path to composite. WHICH materials + the per-layer blend are baked (body_overlay / overlay_*
// modules on shader_behavior). One operation per layer, layer index == UV index (layer 3 is a
// follow-up exception). RE + the classifier method: notes/chr-cel-overlay-model.md,
// notes/dsts-re-appendix.md.

import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getDstsRenderState, getDstsTextureIndex, getDstsUniform } from '@shaders/shaderRegistry';
import type { FeatureResolve } from '@shaders/effects/body_cel/pipeline.defines';

/** How a layer combines with the albedo beneath it. Both are the same weighted
 *  operation on `src.a * strength`; only the combine differs. `add` is RE-confirmed
 *  but not yet implemented in the shader - see the module note. */
export type OverlayBlend = 'lerp' | 'add';

/** One overlay layer.
 *
 *  `uvChannel` is which coordinate the layer samples at: `1` = three's `uv1` (the
 *  engine's v5, layer 2), `0` = the DIFFUSE UV (the engine's v4, layer 3).
 *  Layer 3 genuinely reads the base atlas's coordinate rather than a third UV
 *  set, so this is a coordinate choice, not a layer index. */
export interface OverlayLayer {
  readonly tex: THREE.Texture;
  readonly uvChannel: 0 | 1;
  readonly strength: number;
  readonly blend: OverlayBlend;
}

/** The overlay layers the resolve harness stashed. Empty when the material takes
 *  none - which is the normal case for most of the roster. */
export function getOverlayLayers(mat: THREE.Material): readonly OverlayLayer[] {
  return (mat.userData?.dstsOverlayLayers as OverlayLayer[] | undefined) ?? [];
}

export const bodyOverlayResolve: FeatureResolve = {
  // Granted by the baked body_overlay module. Preserves the retired
  // wantsFeature(mat, 'bodyOverlay') grant.
  gate: (mat) => getDstsRenderState(mat)?.shader_behavior?.includes('body_overlay') ?? false,
  needsUv1: true,
  stashKey: 'dstsOverlayLayers',
  pull: async (mat, gltf: GLTF): Promise<OverlayLayer[] | null> => {
    const idx = getDstsTextureIndex(mat, 'OverlayNormalSampler');
    if (idx === null) return null;
    const tex = (await gltf.parser.getDependency('texture', idx)) as THREE.Texture;
    if (!tex) return null;
    // NOTE: there used to be a per-mesh `isOpaqueAtlas()` decode here - draw the
    // texture to a 2D canvas at load and count non-opaque texels, on the
    // reasoning that a lerp blending by atlas alpha needs an alpha-masked atlas,
    // and a fully-opaque one pastes the whole texture over the mesh (the "white
    // dots on black" bug). It existed because chronomon-hm's body (transparent
    // a03) and wings (opaque a04) share one `shader_hash`, so nothing in the
    // declaration told them apart and the feature had to sniff the bytes.
    //
    // It also needed an exemption, because an IRIS atlas is authored fully
    // opaque on purpose (the lerp legitimately replaces the albedo - that IS the
    // eye), so the body-decal reasoning would have dropped every iris.
    //
    // Program identity separates those meshes statically (their
    // `shader_filenames` differ even though the hash does not), so the gate now
    // answers this in the catalog and the decode is gone - along with a canvas
    // readback of every decal atlas on every load.
    // Decal is color data; getDependency leaves colorSpace unset for textures
    // it didn't wire to a known slot, so tag it sRGB to match the base diffuse.
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    // The blend is per PROGRAM and derived from its disassembly, not a property
    // of the texture or the slot name - tigervespamon and impmon bind the same
    // slot and composite differently. It is baked as sibling modules of
    // `body_overlay`: `overlay_add` flips layer 2 to add, `overlay_l3` adds the
    // third (diffuse-UV) layer, `overlay_l3_add` makes THAT one add. The same
    // modules drive the ChrCel body defines, so the stash matches the shader.
    const modules = getDstsRenderState(mat)?.shader_behavior ?? [];
    const layers: OverlayLayer[] = [];

    // Layer 2: OverlayNormalSampler at uv1, weighted by OverlayStrength.
    layers.push({
      tex,
      uvChannel: 1,
      strength: getDstsUniform(mat, 'OverlayStrength')?.[0] ?? 1,
      blend: modules.includes('overlay_add') ? 'add' : 'lerp',
    });

    // Layer 3: OverlayColorSampler3 at the DIFFUSE UV, weighted by
    // OverlayStrength3. Only when the program actually composites it (baked
    // `overlay_l3`) - several materials BIND the slot without ever sampling it,
    // and on chronomon-hm / chronomon-dm it points at the very same texture as
    // DiffuseColor, so resolving it on binding alone would composite the base
    // atlas over itself.
    const idx3 = getDstsTextureIndex(mat, 'OverlayColorSampler3');
    if (modules.includes('overlay_l3') && idx3 !== null) {
      const tex3 = (await gltf.parser.getDependency('texture', idx3)) as THREE.Texture;
      if (tex3) {
        tex3.colorSpace = THREE.SRGBColorSpace;
        tex3.needsUpdate = true;
        layers.push({
          tex: tex3,
          uvChannel: 0,
          strength: getDstsUniform(mat, 'OverlayStrength3')?.[0] ?? 1,
          blend: modules.includes('overlay_l3_add') ? 'add' : 'lerp',
        });
      }
    }

    return layers;
  },
};
