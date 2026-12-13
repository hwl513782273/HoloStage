// FireCompositeEffect - the RE'd 3-layer translucent fire composite (B opaque lit core / A soft
// alpha-blended body / C emissive glow; recipe in notes/fire-effects.md). A pure lifecycle effect:
// apply is a no-op; in postDispatch it gives every fire mesh (base passes isUvDistortMaterial) two
// sibling meshes (A, C) sharing its geometry/skeleton, tagged userData.fireLayer so the manager skips
// them. Rebuilt each applyAll, so the siblings track the base material's uniforms + visibility.

import * as THREE from 'three';
import { EffectName, type MaterialEffect } from '@shaders/materialEffect';
import { isUvDistortMaterial } from '@shaders/shaderRegistry';
import fireGlowVert from '@shaders/passes/fire_glow.vert.glsl?raw';
import fireGlowFrag from '@shaders/passes/fire_glow.frag.glsl?raw';

/** True iff this mesh is a FireCompositeEffect-owned sibling layer (A or C). The
 *  manager skips these in dispatch / snapshot / disposal; this effect owns them. */
export function isFireLayerMesh(obj: THREE.Object3D): boolean {
  return (obj.userData as { fireLayer?: boolean }).fireLayer === true;
}

type ShaderMat = THREE.ShaderMaterial & { uniforms: Record<string, THREE.IUniform> };

/** Layer A: a translucent twin of the base ChrCel fire material (Layer B). Shares
 *  the base's compiled shader + uniform objects, overriding only `uFireBlend` (1 =
 *  soft body / per-pixel alpha) and the blend/depth state. */
function buildBodyLayerMaterial(base: ShaderMat): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: base.vertexShader,
    fragmentShader: base.fragmentShader,
    // Shallow-copy: every texture/vector uniform stays shared (same object, live
    // aliasing preserved); only uFireBlend gets its own value (1 = soft body).
    uniforms: { ...base.uniforms, uFireBlend: { value: 1 } },
    defines: base.defines,
    lights: (base as unknown as { lights?: boolean }).lights === true,
    side: base.side,
    transparent: true,
    depthWrite: false,
  });
}

/** Layer C: the emissive-only glow. Reads the flame (alpha), emissive gradient
 *  (hue), and noise off the base material's uniforms + the DSTS-sourced
 *  EmissiveIntensity/EmissiveSampler (already on the base as uEmissive/uEmissiveStrength). */
function buildGlowLayerMaterial(base: ShaderMat, skinning: boolean): THREE.ShaderMaterial | null {
  const u = base.uniforms;
  // No emissive gradient -> no hue source -> no glow for this mesh.
  if (!u.uEmissiveMap?.value || !u.uMap?.value) return null;
  const defines: Record<string, string> = { USE_UV1: '' };
  if (skinning) defines.USE_SKINNING = '';
  const uniforms: Record<string, THREE.IUniform> = {
    uMap: u.uMap, // flame - alpha only
    uEmissiveMap: u.uEmissiveMap, // emissive gradient - the hue
    uFireNoise: u.uFireNoise,
    uEmissive: u.uEmissive, // EmissiveIntensity
    uEmissiveStrength: u.uEmissiveStrength, // EmissiveSampler
    uFireTime: u.uFireTime, // per-pane fire clock (aliased from the base's deps.fireClock)
    uFireScroll: u.uFireScroll,
    uFireDistort: u.uFireDistort,
  };
  // Billboarded owner (fb_02): share the base's billboard uniform OBJECTS so
  // BillboardEffect's per-frame update to the base moves the glow with it, and turn
  // on the matching FIRE_GLOW_BILLBOARD vertex branch. Without this the glow would
  // render at the bind-pose mesh while the lit layers face the camera.
  if (u.uBillboardOrigin && u.uBillboardScale && u.uBillboardFrame) {
    defines.FIRE_GLOW_BILLBOARD = '';
    uniforms.uBillboardOrigin = u.uBillboardOrigin;
    uniforms.uBillboardScale = u.uBillboardScale;
    uniforms.uBillboardFrame = u.uBillboardFrame;
  }
  return new THREE.ShaderMaterial({
    vertexShader: fireGlowVert,
    fragmentShader: fireGlowFrag,
    uniforms,
    defines,
    side: base.side,
    transparent: true,
    depthWrite: false,
  });
}

/** Build one sibling layer mesh sharing `base`'s geometry (+ skeleton for skinned),
 *  parented alongside `base` so it inherits the same world transform. */
function makeSibling(base: THREE.Mesh, mat: THREE.Material, orderBump: number): THREE.Mesh | null {
  if (!base.parent) return null;
  const sib = (base as THREE.SkinnedMesh).isSkinnedMesh
    ? new THREE.SkinnedMesh()
    : new THREE.Mesh();
  // copy(recursive=false): transform + geometry + (skeleton/bind for SkinnedMesh),
  // NO children, NO material clone (we set our own below).
  sib.copy(base as THREE.Mesh & THREE.SkinnedMesh, false);
  sib.material = mat;
  // `effectManagedShadow` tells the viewer's shadow pass (applyShadowFlags) that
  // this mesh owns its cast/receive flags - don't re-derive + override them. Set
  // here alongside the flags so a spawned overlay never casts (an additive flame
  // layer has no occluder); without it, applyShadowFlags flipped the glow layer's
  // castShadow back on at load and it cast a hard flame-shaped shadow on the body.
  // `compositeOwner` (generic across effects, see modelViewer/compositeMesh.ts)
  // back-references the mesh this overlay belongs to, so the inspect picker resolves
  // a clicked overlay to its owner and setMeshHidden cascades owner -> overlays - the
  // whole composite reads/hides as ONE mesh, not the owner + N "unnamed" siblings.
  sib.userData = { fireLayer: true, effectManagedShadow: true, compositeOwner: base };
  sib.renderOrder = (base.renderOrder || 0) + orderBump;
  sib.visible = base.visible;
  sib.castShadow = false;
  sib.receiveShadow = false;
  sib.frustumCulled = base.frustumCulled;
  base.parent.add(sib);
  return sib;
}

export class FireCompositeEffect implements MaterialEffect {
  readonly effectName = EffectName.FireComposite;

  /** Sibling layer meshes this effect owns (A + C per fire mesh). */
  private layers: THREE.Mesh[] = [];

  // Never selected by `selectShader`; satisfies the contract only.
  apply(mat: THREE.Material): THREE.Material {
    return mat;
  }

  postDispatch(root: THREE.Object3D): void {
    this.clearLayers();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || isFireLayerMesh(mesh)) return;
      const base = mesh.material;
      if (Array.isArray(base) || !base || !isUvDistortMaterial(base)) return;
      const shaderBase = base as ShaderMat;
      if (!shaderBase.uniforms) return;
      const skinning = !!shaderBase.defines && 'USE_SKINNING' in shaderBase.defines;

      // Layer A - soft translucent lit body (renderOrder base+1).
      const aMesh = makeSibling(mesh, buildBodyLayerMaterial(shaderBase), 1);
      if (aMesh) this.layers.push(aMesh);

      // Layer C - emissive-only glow (renderOrder base+2). Tagged `fireGlow` so
      // the selective-bloom pass treats it as an emissive source (its blue is the
      // in-game glow; bloom softens the hard mask into the game's luminous halo).
      const glow = buildGlowLayerMaterial(shaderBase, skinning);
      if (glow) {
        const cMesh = makeSibling(mesh, glow, 2);
        if (cMesh) {
          cMesh.userData.fireGlow = true;
          this.layers.push(cMesh);
        }
      }
    });
  }

  dispose(): void {
    this.clearLayers();
  }

  /** Remove + dispose every owned sibling layer. Only the layer MATERIALS are
   *  disposed - their textures are shared with the base material and freed by the
   *  manager's model-disposal pass. */
  private clearLayers(): void {
    for (const s of this.layers) {
      s.parent?.remove(s);
      const m = s.material;
      if (Array.isArray(m)) m.forEach((x) => x?.dispose());
      else m?.dispose();
    }
    this.layers = [];
  }
}
