// The engine's chr depth prepass, reproduced: a depth-only pass (LessEqual, ID buffer) then a colour
// pass (depthFunc EQUAL), so exactly ONE chr surface survives per pixel and overlapping transparent
// surfaces cannot double-blend regardless of draw order (fixes the "far wing draws over near" family).
// Scope = transparent chr materials minus additive (a measured exception). The prepass material is a
// CLONE of the colour material so the two passes agree bit-for-bit on alpha + every discard (the EQUAL
// test demands it). Full architecture + eid provenance: notes/transparency-and-cards.md.

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';

/** Marks a mesh as a spawned prepass sibling (so we never recurse into one, so the
 *  manager's snapshot/restore/dispose passes leave it to this effect, and so the bloom
 *  pass can skip it - it writes no colour and must not be treated as an emissive
 *  source). */
export function isChrDepthPrepassMesh(obj: THREE.Object3D): boolean {
  return (obj.userData as { chrDepthPrepass?: boolean }).chrDepthPrepass === true;
}

/** Which materials get a prepass. Keyed on STATE plus "the chr pipeline owns this
 *  mesh" (`resolvedEffect`, stamped by the manager during dispatch - null means the
 *  vanilla glTF fallback, which is not a chr draw and is left alone). No hash list and
 *  no per-model rows, so this cannot drift from what the pipeline actually dispatched.
 *
 *  Opaque materials are excluded because a z-prepass is equivalent to ordinary depth
 *  testing for them; additive because the engine measurably draws those in a separate
 *  LessEqual pass with no prepass entry, and because additive commutes anyway. */
function needsDepthPrepass(mat: THREE.Material | THREE.Material[]): mat is THREE.ShaderMaterial {
  if (Array.isArray(mat) || !mat) return false;
  // Recovered second bucket: some translucent chr surfaces composite with each other
  // rather than resolving to one per pixel (the insect `wing` family). See
  // RenderState.noDepthPrepass.
  if ((mat.userData as { noDepthPrepass?: boolean }).noDepthPrepass) return false;
  if (!mat.transparent) return false;
  if (mat.blending === THREE.AdditiveBlending) return false;
  return (mat.userData as { resolvedEffect?: string | null })?.resolvedEffect != null;
}

/** Depth-only clone of a chr material: same program, same discard, but it
 *  writes depth instead of colour. `transparent: false` puts it in three's OPAQUE
 *  queue, which always renders before the transparent queue - so the prepass is
 *  complete before the first colour card draws, without relying on renderOrder. */
function buildPrepassMaterial(base: THREE.ShaderMaterial): THREE.ShaderMaterial {
  const mat = base.clone();
  // SHARE the uniforms object rather than keeping clone()'s deep copy. The two
  // passes must agree on the final vertex position as well as the discard, and
  // several uniforms are rewritten per frame by other effects that only know about
  // the BASE material: the billboard transform (BillboardEffect), the texture-anim
  // clock, the animated UV offsets. With a private copy the prepass renders the
  // geometry from stale values - measured on MirageGaogamon BM's `ef_hammer_02`
  // billboard, whose clone held the initial uBillboardOrigin while the card had
  // moved - so it seeds depth in the WRONG place and the card fails its EQUAL test.
  // Sharing keeps them in lockstep by construction. Safe because the prepass writes
  // no colour, so there is no uniform it would ever want to differ on.
  mat.uniforms = base.uniforms;
  mat.colorWrite = false;
  mat.depthWrite = true;
  mat.depthTest = true;
  mat.depthFunc = THREE.LessEqualDepth;
  mat.transparent = false;
  mat.blending = THREE.NoBlending;
  return mat;
}

export class ChrDepthPrepassEffect implements MaterialEffect {
  readonly effectName = EffectName.ChrDepthPrepass;

  /** Sibling prepass meshes this effect owns (one per transparent chr mesh). */
  private layers: THREE.Mesh[] = [];

  // Never selected by `selectShader`; satisfies the contract only.
  apply(mat: THREE.Material): THREE.Material {
    return mat;
  }

  postDispatch(root: THREE.Object3D, _enabled: boolean, _deps: EffectDeps): void {
    this.clearLayers();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || isChrDepthPrepassMesh(mesh)) return;
      const base = mesh.material;
      if (!needsDepthPrepass(base)) return;
      // A hidden mesh contributes no depth - skip it, so its prepass can never
      // occlude a visible surface behind it. applyAll has already settled
      // `mesh.visible` by the time postDispatch runs.
      if (!mesh.visible) return;

      const sib = this.makeSibling(mesh, buildPrepassMaterial(base));
      if (!sib) return;
      this.layers.push(sib);

      // Only now flip the colour pass to EQUAL - paired with the prepass that just
      // spawned. A surface left on EQUAL with no prepass would test against whatever
      // opaque geometry is behind it and render NOTHING, so the two must be set
      // together or not at all.
      base.depthWrite = false;
      base.depthTest = true;
      base.depthFunc = THREE.EqualDepth;
      base.needsUpdate = true;
    });
  }

  dispose(): void {
    this.clearLayers();
  }

  /** Build the sibling prepass mesh sharing `base`'s geometry (+ skeleton for
   *  skinned), parented alongside it so it inherits the same world transform. */
  private makeSibling(base: THREE.Mesh, mat: THREE.Material): THREE.Mesh | null {
    if (!base.parent) return null;
    const sib = (base as THREE.SkinnedMesh).isSkinnedMesh
      ? new THREE.SkinnedMesh()
      : new THREE.Mesh();
    // copy(recursive=false): transform + geometry + (skeleton/bind for
    // SkinnedMesh), NO children, NO material clone (we set our own).
    sib.copy(base as THREE.Mesh & THREE.SkinnedMesh, false);
    sib.material = mat;
    // `effectManagedShadow` stops the viewer's shadow pass re-deriving cast/receive
    // on a spawned pass; `compositeOwner` makes the inspect picker resolve a click
    // to the real mesh and makes an owner hide cascade here (see compositeMesh.ts).
    sib.userData = { chrDepthPrepass: true, effectManagedShadow: true, compositeOwner: base };
    sib.visible = base.visible;
    sib.castShadow = false;
    sib.receiveShadow = false;
    sib.frustumCulled = base.frustumCulled;
    base.parent.add(sib);
    return sib;
  }

  /** Remove + dispose every owned prepass sibling. Only the sibling MATERIALS are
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
