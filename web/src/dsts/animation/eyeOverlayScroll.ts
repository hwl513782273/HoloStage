// Pick which row of the eye-expression atlas the body samples by shifting
// UV2.v on every eye-overlay material's base-color texture. b01 is a
// 4-row stacked atlas (open / closed / smile / angry); UV2.v in [0, 0.25)
// lands on band 0 by default and `offset.y = rowIdx * 0.25` walks through
// the others.
//
// Post-M5 the bound texture is the baked overlay canvas (or the raw `b01`
// atlas before baking). Identification uses the canonical slot signature
// via the shared `isEyeOverlayMaterial` predicate (exported from
// `eyeOverlayBake.ts`): an eye-overlay material is one whose `texture_slots`
// carry a `b01` family stem. The iris layer is optional, so mask-shape eyes
// (skullgreymon, devimon, icedevimon) scroll their baked rows too.
//
// Also scrolls the eye-emissive glow atlas (the `b01`-family `em` wired to
// `emissiveMap`, sampled via UV2) by the same offset, so glowing eyes track
// the selected expression in lockstep with the base overlay.
//
// Pure post-dispatch effect - owns no materials. Always-on once a model
// has eye-overlay atlases. The row is set via
// `manager.updateDeps({ eyeExpressionRow })` from the expression-selector UI.

import type * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import {
  hasDstsVertexStream,
  isEyeOverlayMaterial,
  isExpressionEmissiveMaterial,
} from '@shaders/shaderRegistry';

function getBaseColorTexture(mat: THREE.Material): THREE.Texture | null {
  const std = (mat as THREE.MeshStandardMaterial).map;
  if (std) return std;
  // ChrCelEffect (experimental mode) replaces the material with a
  // ShaderMaterial that holds the composed eye-overlay atlas in `uniforms.uMap`
  // (no `.map`). Its `uMapOffset` uniform aliases this texture's `offset`, so
  // scrolling `offset.y` here still walks the expression row under chr-cel.
  const uMap = (mat as THREE.ShaderMaterial).uniforms?.uMap?.value;
  return (uMap as THREE.Texture | undefined) ?? null;
}

/** Eye-emissive materials carry a 4-row glow atlas (the iris/sclera expression
 *  `em` wired to `emissiveMap`) sampled via UV2 - same expression layout as the
 *  base eye overlay, so the active row scrolls the same way. The body-glow
 *  emissive (`a01em`) rides UV0 and is excluded: gate on the em atlas being an
 *  EXPRESSION overlay, not on "has a UV2 stream" - meramon-family fire bodies
 *  carry UV2 too but their a01em must not scroll. Mirrors the channel-1 retarget
 *  in `applyEmissiveComposer`. */
function getEyeEmissiveMap(mat: THREE.Material): THREE.Texture | null {
  const emissiveMap = (mat as THREE.MeshStandardMaterial).emissiveMap ?? null;
  if (!emissiveMap || !hasDstsVertexStream(mat, 'UV2') || !isExpressionEmissiveMaterial(mat)) {
    return null;
  }
  return emissiveMap;
}

export class EyeOverlayScrollEffect implements MaterialEffect {
  readonly effectName = EffectName.EyeOverlayScroll;

  // Pure post-dispatch effect - never selected by `selectShader`, so `apply` is
  // an identity no-op (kept only to satisfy the MaterialEffect contract).
  apply(mat: THREE.Material): THREE.Material {
    return mat;
  }

  postDispatch(root: THREE.Object3D, enabled: boolean, deps: EffectDeps): void {
    if (!enabled) return;
    const offset = (deps.eyeExpressionRow * (1 / deps.eyeExpressionRowsTotal)) % 1;
    const seen = new Set<THREE.Texture>();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat) continue;
        // Scroll the base eye-overlay atlas (sclera/iris) and the emissive
        // glow atlas independently - a material may carry either or both.
        const tex = isEyeOverlayMaterial(mat) ? getBaseColorTexture(mat) : null;
        if (tex && !seen.has(tex)) {
          seen.add(tex);
          tex.offset.y = offset;
          tex.needsUpdate = true;
        }
        const emTex = getEyeEmissiveMap(mat);
        if (emTex && !seen.has(emTex)) {
          seen.add(emTex);
          emTex.offset.y = offset;
          emTex.needsUpdate = true;
        }
      }
    });
  }
}
