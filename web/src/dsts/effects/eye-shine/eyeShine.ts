// EyeShineEffect - the additive wet-eye highlight pass. Owns the separate eye hemisphere
// meshes (the ones carrying the matcap InnerGrowAValue slot / baked eye_shine role and no
// iris diffuse); selectShader dispatches them here. Shares none of the body BxDF, so it's
// its own small shader - and, per the roster (matcap 100%, mask/color ~91% + safe
// defaults for the rest), ONE static program, not a composed one. The clean GLSL lives in
// eye_shine.{vert,frag}.glsl. Mechanism: notes/chr-cel-shader-reference.md.

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import { getDstsUniform } from '@shaders/shaderRegistry';
import { setDeclaredState } from '@shaders/renderstate/renderState';
import eyeShineVert from './eye_shine.vert.glsl?raw';
import eyeShineFrag from './eye_shine.frag.glsl?raw';

// Per-eye matcap tilt - the game's `cb0[7].xy`, two Euler angles (radians) that rotate the
// matcap sphere so the glint orients to each eye's facing direction. Carried in the GLB
// under the misleading name `MetalicValue` (= `ViewOffset`, uniform id 153); 286 of 1010
// eye-matcap materials carry a nonzero tilt. See ../dsts-extractor/notes/uniform_name_audit.md.
const EYE_MATCAP_TILT: [number, number] = [0, 0];

/** A shared 1x1 white texture bound as the mask when a model has no b01m expression mask,
 *  so the shader can sample `uEyeMask` unconditionally (`.g` = 1 -> the crop is a no-op).
 *  Built once, shared across models like the env cube; never disposed (1x1). */
let whiteMask: THREE.DataTexture | null = null;
function getWhiteMask(): THREE.DataTexture {
  if (!whiteMask) {
    whiteMask = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    whiteMask.colorSpace = THREE.NoColorSpace;
    whiteMask.needsUpdate = true;
  }
  return whiteMask;
}

/** This eye's `cb0[7].xy` tilt, from the material's stamped `MetalicValue` (= `ViewOffset`).
 *  Falls back to no rotation when absent. */
function eyeMatcapTilt(mat: THREE.Material): [number, number] {
  const v = getDstsUniform(mat, 'MetalicValue');
  if (!v || v.length < 2) return EYE_MATCAP_TILT;
  return [v[0], v[1]];
}

/** Render side for the eye material: the material's own glTF side or FrontSide. */
function resolveSide(mat: THREE.Material): THREE.Side {
  return (mat as { side?: THREE.Side }).side ?? THREE.FrontSide;
}

function maybeMap(mat: THREE.Material): THREE.Texture | null {
  return (mat as { map?: THREE.Texture | null }).map ?? null;
}

export class EyeShineEffect implements MaterialEffect {
  readonly effectName = EffectName.EyeShine;

  apply(mat: THREE.Material, mesh: THREE.Mesh, deps: EffectDeps): THREE.Material {
    const skinning = (mesh as THREE.SkinnedMesh).isSkinnedMesh === true;
    // The e01h shine atlas - GLTFLoader wires it into `.map` (the baseColorTexture index ==
    // the InnerGrowAValue slot); MatcapComposer swizzled its alpha highlight -> RGB at load.
    // Every eye-shine material binds one (roster: 100%). It is linear lookup data, so drop
    // GLTFLoader's sRGB tag.
    const tex = maybeMap(mat);
    if (tex) {
      tex.colorSpace = THREE.NoColorSpace;
      tex.needsUpdate = true;
    }

    // b01m expression mask (resolved once per model into deps). ~9% of models carry none;
    // a white 1x1 dummy stands in so the shader samples unconditionally. When present, the
    // expression row is walked in-shader via the offset (same row math as the eye overlay).
    const eyeMask = deps.eyeShineMask;
    const offsetY = eyeMask ? deps.eyeExpressionRow * (1 / deps.eyeExpressionRowsTotal) : 0;

    const shaderMat = new THREE.ShaderMaterial({
      vertexShader: eyeShineVert,
      fragmentShader: eyeShineFrag,
      uniforms: {
        uMatcap: { value: tex },
        uMatcapTilt: { value: new THREE.Vector2().fromArray(eyeMatcapTilt(mat)) },
        uEyeMask: { value: eyeMask ?? getWhiteMask() },
        uEyeMaskOffset: { value: new THREE.Vector2(0, offsetY) },
      },
      lights: false,
      // Skinning is the only program axis; it rides three's own USE_SKINNING chunks.
      defines: skinning ? { USE_SKINNING: '' } : {},
    });
    // COLOR_0.a is a crop weight; when a mesh carries no COLOR_0 the attribute reads this
    // default so the crop is a clean no-op (`.a` = 1) rather than a stale/garbage value.
    shaderMat.defaultAttributeValues = { color: new Float32Array([1, 1, 1, 1]) };
    shaderMat.name = mat.name;
    // Carry the canonical extras forward INTACT - including the matcap `InnerGrowAValue`
    // slot. `meshParticipatesInShadow` (viewer.ts) excludes the eye-shine hemispheres from
    // shadow by reading the LIVE material through `meshHasMatcapMaterial`, so the slot must
    // survive onto this replacement. (Re-dispatch is safe: the manager restores the vanilla
    // material before re-selecting, so this live material never re-enters selectShader.)
    shaderMat.userData = { ...mat.userData };
    // Pure additive shine over the body-painted eye: the matcap's black background adds
    // nothing, only highlights add. No depth write so it never occludes the iris. Cull side is
    // the material's own glTF side. DECLARED for applyRenderState (the sole render-state writer).
    setDeclaredState(shaderMat, {
      transparent: true,
      additive: true,
      depthWrite: false,
      side: resolveSide(mat),
    });
    // One program per skinning state (matcap/mask/color are always compiled in).
    shaderMat.customProgramCacheKey = () => (skinning ? 'eyeshine|s' : 'eyeshine');
    return shaderMat;
  }
}
