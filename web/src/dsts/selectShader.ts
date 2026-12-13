// Deterministic per-mesh shader selection - the engine model.
//
// The game selects ONE shader program per draw, keyed on its `shader_hash`
// (the runtime program ID). This resolver mirrors that: given a material, its
// mesh, the viewer's current shading mode, and the shared deps, it returns the
// single `MaterialEffect` that owns the mesh - or `null` for vanilla glTF.
// There is no marking pass, no competing `claims()`, no first-enabled-wins
// race. One mesh -> one shader, decided here.
//
// Resolution order:
//   1. Whole-scene diagnostic modes (wireframe / metal / rough) override all.
//   2. Inverted-hull outline shells - dispatched on the canonical
//      `extras.dsts.shader_hash` (the enumerated outline-hash set, disjoint from
//      all body shaders), drawn under the toon (chr-cel) mode only (the manager
//      hides the mesh in every other mode). The outline is ONE shader compiled
//      per skinning-width/feature, so the set is ~120 shared hashes, not
//      per-character - see `isOutlineMesh`.
//   3. The genuinely-distinct game shaders - eye-lash / hair-mask / blend-opacity
//      - dispatch on the extractor-baked `extras.dsts_render.role` (the switch at
//      the top), which builds each effect from its baked config. Flame meshes ride
//      the ChrCel flow branch, hidden by the "Flames" toggle in the manager (like
//      eye-shine / outline).
//   3.5 eye shine - the additive matcap hemispheres (eye_L/eye_R ...), dispatched
//      by the stable `InnerGrowAValue` slot signature, NOT the hash: 2 of its ~20
//      program hashes are also used by non-matcap materials, so a hash set would
//      misfire here (unlike the outline's set, which is disjoint). chr-cel only;
//      every other mode hides the hemisphere (the manager drops its
//      `mesh.visible`, exactly like the outline shells).
//   4. body / cape / gem - the chr ubershader catch-all (`ChrCel`), unless the
//      PBR diagnostic mode (`none`) asks for vanilla glTF.

import type * as THREE from 'three';
import type { ShadingMode } from '@shaders/materialEffect';
import { type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import { getDstsRenderState, isMatcapMaterial } from '@shaders/shaderRegistry';
import { ChrCelEffect } from '@shaders/effects/body_cel/chrCel';
import { EyeShineEffect } from '@shaders/effects/eye-shine/eyeShine';
import { LashRowEffect } from '@shaders/effects/alpha-mode/lashRow';
import { MaskAlphaEffect } from '@shaders/effects/alpha-mode/maskAlpha';
import { BlendOpacityEffect } from '@shaders/effects/alpha-mode/blendOpacity';
import { OutlineInflationEffect, isOutlineMesh } from '@shaders/effects/outline/outlineInflation';
import { WireframeEffect } from '@shaders/effects/diagnostic/wireframe';
import { DebugMetalEffect } from '@shaders/effects/diagnostic/debugMetal';
import { DebugRoughEffect } from '@shaders/effects/diagnostic/debugRough';
import { DebugNormalEffect } from '@shaders/effects/diagnostic/debugNormal';

export { isOutlineMesh };

// The mode/catch-all effects are stateless transforms, so one shared instance
// of each is enough. The role-dispatched effects (lash / mask / blend) build a
// fresh instance per material from their baked config, in the switch below.
const chrCel = new ChrCelEffect();
const eyeShine = new EyeShineEffect();
const outlineInflation = new OutlineInflationEffect();
const wireframe = new WireframeEffect();
const debugMetal = new DebugMetalEffect();
const debugRough = new DebugRoughEffect();
const debugNormal = new DebugNormalEffect();

/**
 * Resolve the single effect that owns this material+mesh under `mode`, or
 * `null` for the vanilla glTF material. See the file header for the order.
 */
export function selectShader(
  mat: THREE.Material,
  mesh: THREE.Mesh,
  mode: ShadingMode,
  _deps: EffectDeps,
): MaterialEffect | null {
  // 1. Whole-scene diagnostic overrides win over everything.
  if (mode === 'wireframe') return wireframe;
  if (mode === 'debug-metal') return debugMetal;
  if (mode === 'debug-rough') return debugRough;
  if (mode === 'debug-normal') return debugNormal;

  // v3: dispatch on the extractor-baked `role` (extras.dsts_render.role) when the
  // material carries one - the canonical replacement for the shader_hash / signature
  // dispatch below. Baked role == the resolvedEffect the inference reaches (validated
  // byte-identical), so a re-exported model dispatches identically; the inference below
  // stays as the fallback for un-re-exported models and is removed by the rip-out once
  // the whole roster is baked.
  const rs = getDstsRenderState(mat);
  const bakedRole = rs?.role;
  if (bakedRole != null) {
    switch (bakedRole) {
      case 'chr_cel':
        return mode === 'none' ? null : chrCel;
      case 'eye_shine':
        return mode === 'none' ? null : eyeShine;
      case 'outline_inflation':
        return mode === 'chr-cel' ? outlineInflation : null;
      // Standalone shade roles: build the effect from the BAKED config
      // (extras.dsts_render), so no catalog.ts shade row is needed. The lash
      // expression row + hair alpha-test cutoff are baked in shader_behavior.json;
      // BlendOpacity takes no config. New instances are fine - the effects are
      // stateless config appliers.
      case 'lash_row': {
        // The expression row is baked; a model exported before the config bake
        // carries none and falls through to the inference below.
        if (rs!.lash_row != null) return new LashRowEffect({ row: rs!.lash_row });
        break;
      }
      case 'mask_alpha':
        return new MaskAlphaEffect({ cutoff: rs!.mask_cutoff ?? 0.5 });
      case 'blend_opacity':
        return new BlendOpacityEffect();
    }
    // Unknown/unhandled baked role -> fall through to the inference below.
  }

  // 2. Outline shells: inflated under the toon mode, hidden otherwise (the
  //    manager drops `mesh.visible` for non-chr-cel modes, so the null here
  //    never actually renders).
  if (isOutlineMesh(mesh)) {
    return mode === 'chr-cel' ? outlineInflation : null;
  }

  // 3.5 Eye shine - the additive matcap hemispheres (eye_L/eye_R ...), dispatched
  //    by the stable `InnerGrowAValue` slot signature rather than enumerating its
  //    program hashes. chr-cel only; under PBR `none` the manager hides the
  //    hemisphere (the matcap isn't interpreted outside toon), so the vanilla
  //    material returned here never actually renders.
  if (isMatcapMaterial(mat)) {
    return mode === 'none' ? null : eyeShine;
  }

  // 4. body / cape / gem - the chr ubershader catch-all.
  if (mode === 'none') return null; // PBR diagnostic: vanilla glTF
  return chrCel;
}
