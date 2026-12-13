// The load-time feature-resolve harness: run every body_cel feature's `resolve` descriptor over a
// freshly-loaded glb, pulling the orphaned atlas(es) each feature's GLSL reads and stashing the
// payload on `material.userData[stashKey]`. This is the single driver for what used to be four
// near-parallel per-overlay resolvers (overlays/{overlayLayers,flowOverlay,wingScroll,effMask}.ts):
// each repeated the same skeleton (traverse -> filter -> getDependency -> tag -> stash), so the
// skeleton lives here once and each feature owns only its bespoke `pull` body (in its own folder).

import type * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getDstsUniform } from '@shaders/shaderRegistry';
import type { BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';

/** Read a 2-tuple scroll uniform, defaulting each lane. Shared by the flow/wing scroll pulls
 *  (identical helper in both before they were co-located). */
export function vec2Uniform(
  mat: THREE.Material,
  name: string,
  fallback: [number, number],
): [number, number] {
  const v = getDstsUniform(mat, name);
  if (!v || !v.length) return fallback;
  return [v[0] ?? fallback[0], v[1] ?? fallback[1]];
}

/**
 * Resolve every feature's load-time textures onto the model's materials. One `gltf.scene.traverse`
 * collects each material's UV1 presence (three names TEXCOORD_1 `uv1`, older builds `uv2`); then,
 * for each feature that declares a `resolve`, every candidate material where `gate(mat)` holds (and
 * a UV1 exists when `needsUv1`) has its `pull` run and any non-null payload stashed DIRECTLY on
 * `material.userData[stashKey]` (not a spread-replace - a material may match >1 feature, and each
 * stash must survive). A failed pull leaves that material unresolved. No-op when no feature resolves.
 */
export async function resolveFeatureTextures(
  gltf: GLTF,
  features: readonly BodyCelFeature[],
): Promise<void> {
  const resolvers = features.filter((f) => f.resolve);
  if (resolvers.length === 0) return;

  // One traversal: material -> whether any mesh using it carries the layer-2 UV. Computed once and
  // read only by `needsUv1` features (the others ignore it).
  const info = new Map<THREE.Material, { hasUv1: boolean }>();
  gltf.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const hasUv1 =
      mesh.geometry.getAttribute('uv1') != null || mesh.geometry.getAttribute('uv2') != null;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const prev = info.get(mat);
      info.set(mat, { hasUv1: (prev?.hasUv1 ?? false) || hasUv1 });
    }
  });

  for (const feature of resolvers) {
    const r = feature.resolve!;
    for (const [mat, { hasUv1 }] of info) {
      if (!r.gate(mat)) continue;
      if (r.needsUv1 && !hasUv1) continue; // no layer UV -> can't place the layer; skip
      try {
        const payload = await r.pull(mat, gltf);
        if (payload != null) {
          // Write the stash key DIRECTLY (not a `{...userData}` spread): a material that matches
          // more than one feature must not lose an earlier feature's stash to a later replace.
          (mat.userData as Record<string, unknown>)[r.stashKey] = payload;
        }
      } catch {
        // Texture pull failed - leave the material unresolved (no stash).
      }
    }
  }
}
