// Effect dispatcher. Owns the per-load snapshot of the model's vanilla glTF
// materials, the current shading mode, and the ordered list of lifecycle
// effects (those with a `postDispatch`/`update`/`dispose` hook).
//
// Material selection is deterministic and lives in ONE place - `selectShader`
// (see `selectShader.ts`): one mesh -> one shader, the way the engine does it.
// There is no marking pass, no competing `claims()`, no per-effect enabled
// race. The manager just drives the loop:
//
//   1. setRoot(model) -> snapshot vanilla materials
//   2. applyAll():
//      a. restore every mesh.material from snapshot
//      b. per mesh: set `mesh.visible` (outline shells hide outside chr-cel),
//         then route each material slot through `selectShader` -> `apply()`
//      c. for every registered lifecycle effect, call optional
//         `postDispatch(root, true, deps)`
//   3. tick(dt) -> fan out to lifecycle effects' `update()` hook

import type * as THREE from 'three';
import type { ShadingMode } from '@shaders/materialEffect';
import {
  type EffectDeps,
  type MaterialEffect,
  type MaterialOrArray,
} from '@shaders/materialEffect';
import { isOutlineMesh, selectShader } from '@shaders/selectShader';
import { isFireLayerMesh } from '@shaders/passes/fireComposite';
import { isChrDepthPrepassMesh } from '@shaders/passes/chrDepthPrepass';
import { forEachCompositeChild } from '@shaders/compositeMesh';
import { resolveRecipe } from '@shaders/renderstate/resolve';
import { applyRenderState, getDeclaredState } from '@shaders/renderstate/renderState';
import {
  isEyeShadowMaterial,
  isMatcapMaterial,
  isUvDistortMaterial,
} from '@shaders/shaderRegistry';
import { collectProtectedTextures, disposeMaterialTextures } from '@shaders/disposal';

/** A mesh is an eye-shine hemisphere when any of its materials is matcap-bound
 *  (the additive eye-shine layer; carries no iris diffuse). */
function isEyeShineMesh(mesh: THREE.Mesh): boolean {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return mats.some((m) => m != null && isMatcapMaterial(m));
}

/** A mesh is the `eye_s` upper-eye shading shell when any of its materials
 *  carries the eye_s shader hash (the translucent cel eye tint). */
function isEyeShadowMesh(mesh: THREE.Mesh): boolean {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return mats.some((m) => m != null && isEyeShadowMaterial(m));
}

/** A mesh is a flame mesh when any of its materials carries the noise-distortion
 *  flame-boil signature (`isUvDistortMaterial` - the churn family now on the ChrCel
 *  ubershader). The "Flames" toggle hides the whole mesh: a fire mesh rendered
 *  without its fire path is mis-rendered, so we drop it entirely rather than fall
 *  back to a vanilla material. */
function isFlameMesh(mesh: THREE.Mesh): boolean {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return mats.some((m) => m != null && isUvDistortMaterial(m));
}

export class EffectsManager {
  /** Effects with a lifecycle hook (`postDispatch`/`update`/`dispose`), fanned
   *  out on every applyAll / tick / dispose. Material *selection* does not go
   *  through this list - that's `selectShader`. */
  private lifecycle: MaterialEffect[] = [];
  private root: THREE.Object3D | null = null;
  private baseSnapshot: Map<THREE.Mesh, MaterialOrArray> | null = null;
  private deps: EffectDeps;
  private mode: ShadingMode = 'none';
  // Optional post-applyAll hook (bloom re-scan): fired after every dispatch +
  // postDispatch pass, since FireCompositeEffect rebuilds its sibling glow layers
  // each applyAll and the selective-bloom tracking must re-find them.
  private onApplied?: (root: THREE.Object3D) => void;
  // Count of meshes hidden via the inspect visibility toggle (userData.userHidden).
  // While > 0 the inverted-hull outline shells are force-hidden (see applyAll /
  // applyOutlineVisibility) so they don't float where a removed mesh used to be.
  private userHiddenCount = 0;

  constructor(deps: EffectDeps) {
    this.deps = deps;
  }

  /** Register a lifecycle effect (one with a `postDispatch`/`update`/`dispose`
   *  hook). Pure selection effects (chr-cel, wireframe, debug, outline, the
   *  hash-dispatched shaders) are NOT registered - `selectShader` owns them. */
  register(effect: MaterialEffect): this {
    this.lifecycle.push(effect);
    return this;
  }

  /** Set the scene-level shading mode and re-apply. */
  setMode(mode: ShadingMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.applyAll();
  }

  getMode(): ShadingMode {
    return this.mode;
  }

  /**
   * Mutate the shared deps and re-apply. Used when async resources arrive
   * (env cube, eye-shine mask) or when user-driven state changes (eye
   * expression row, flame toggle).
   */
  updateDeps(mutator: (deps: EffectDeps) => void): void {
    mutator(this.deps);
    this.applyAll();
  }

  getDeps(): Readonly<EffectDeps> {
    return this.deps;
  }

  /**
   * Attach (or detach with null) a freshly-loaded model. Snapshots the
   * vanilla materials so future re-applies can restore from baseline.
   */
  setRoot(root: THREE.Object3D | null): void {
    if (this.root && this.baseSnapshot) {
      this.disposeModelResources(this.root, this.baseSnapshot);
    }
    this.root = root;
    this.baseSnapshot = root ? snapshotMaterials(root) : null;
    // New model: its fresh meshes carry no userData.userHidden flags.
    this.userHiddenCount = 0;
    this.applyAll();
  }

  /** Hide/show one mesh via the inspect visibility toggle. Sets the per-mesh
   *  flag applyAll re-asserts, flips `mesh.visible` directly (no GLSL recompile),
   *  and re-evaluates the outline shells (force-hidden while any mesh is hidden). */
  setMeshHidden(mesh: THREE.Mesh, hidden: boolean): void {
    if ((mesh.userData.userHidden === true) === hidden) return;
    mesh.userData.userHidden = hidden;
    this.userHiddenCount += hidden ? 1 : -1;
    mesh.visible = !hidden;
    this.syncCompositeOverlays(mesh, hidden);
    this.applyOutlineVisibility();
  }

  /** Cascade an owner mesh's hidden state to its spawned composite overlays (tagged
   *  `userData.compositeOwner`, e.g. FireCompositeEffect's fire layers). applyAll's
   *  postDispatch already rebuilds overlays mirroring the owner's visibility; this
   *  closes the gap for the direct setMeshHidden path (which flips visibility without
   *  a rebuild), so hiding a composite hides its whole stack in one action. Overlays
   *  never touch `userHiddenCount` - they follow their owner, not an independent
   *  toggle. */
  private syncCompositeOverlays(owner: THREE.Mesh, hidden: boolean): void {
    if (!this.root) return;
    forEachCompositeChild(this.root, owner, (child) => {
      (child as THREE.Mesh).visible = !hidden;
    });
  }

  /** Un-hide every user-hidden mesh (the Debug section reset). No-op when none
   *  are hidden. Recomputes from the cleared flags via applyAll so outline +
   *  every other effect-managed visibility lands correctly. */
  resetHiddenMeshes(): void {
    if (!this.root || this.userHiddenCount === 0) return;
    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.userData.userHidden === true) mesh.userData.userHidden = false;
    });
    this.userHiddenCount = 0;
    this.applyAll();
  }

  hasHiddenMeshes(): boolean {
    return this.userHiddenCount > 0;
  }

  /** Re-assert outline-shell visibility against the current mode + hidden state
   *  without a material rebuild - outline shells render only under chr-cel with
   *  no mesh user-hidden. Mirrors the outline branch of applyAll's visibility line. */
  private applyOutlineVisibility(): void {
    if (!this.root) return;
    const show = this.mode === 'chr-cel' && this.userHiddenCount === 0;
    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && isOutlineMesh(mesh)) mesh.visible = show;
    });
  }

  applyAll(): void {
    if (!this.root || !this.baseSnapshot) return;
    restoreMaterials(this.root, this.baseSnapshot);

    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      // Spawned sibling layers belong to the effect that made them, not to the model.
      if (!mesh.isMesh || isFireLayerMesh(mesh) || isChrDepthPrepassMesh(mesh)) return;
      // Two mesh-level visibility special-cases (every other mesh starts
      // visible; an effect's `apply()` may still flip `mat.visible` - lash rows,
      // fb anchors):
      //   1. Inverted-hull outline shells only make sense under the toon
      //      (chr-cel) mode; elsewhere they'd be solid shells occluding the
      //      model. (Visibility half of the outline selection in `selectShader`.)
      //   2. Eye-shine hemispheres render only under chr-cel (the additive matcap
      //      shine), subject to the "Eye shine" toggle. Every other mode hides
      //      them, same as the outline: we don't interpret the matcap under PBR /
      //      diagnostic shading, so a shown hemisphere reads as an opaque blob.
      //   3. The eye_s shading shell (the translucent cel eye tint) is the same
      //      story - a cel-only overlay that renders opaque outside chr-cel, so it
      //      hides in every non-cel mode too (no toggle; it's not user-facing).
      //   4. Flame meshes hide entirely when the "Flames" toggle is off. A fire
      //      mesh rendered by anything but its fire shader is mis-rendered, so we
      //      drop the whole mesh (like eye-shine) instead of a vanilla fallback.
      // Outline shells render only under chr-cel - and also force-hide whenever
      // any mesh is user-hidden, so the inverted hull doesn't float where a
      // removed mesh used to be. This overrides the outline thickness slider
      // (which routes through applyAll) until the hidden meshes are restored.
      const hideOutline =
        isOutlineMesh(mesh) && (this.mode !== 'chr-cel' || this.userHiddenCount > 0);
      const hideEyeShine =
        isEyeShineMesh(mesh) && (this.mode !== 'chr-cel' || !this.deps.eyeShineVisible);
      const hideEyeShadow = this.mode !== 'chr-cel' && isEyeShadowMesh(mesh);
      const hideFlame = isFlameMesh(mesh) && !this.deps.flameEffectsVisible;
      // User-hidden via the inspect visibility toggle (in-memory per-mesh flag,
      // set in setMeshHidden). Re-asserted here so a later dispatch (mode/effect/
      // lighting change) doesn't un-hide it.
      const userHidden = mesh.userData.userHidden === true;
      mesh.visible = !hideOutline && !hideEyeShine && !hideEyeShadow && !hideFlame && !userHidden;

      const cur = mesh.material;
      if (Array.isArray(cur)) {
        mesh.material = cur.map((m) => (m ? this.dispatchMaterial(m, mesh) : m));
      } else if (cur) {
        mesh.material = this.dispatchMaterial(cur, mesh);
      }
    });

    for (const effect of this.lifecycle) {
      effect.postDispatch?.(this.root, true, this.deps);
    }
    // Post-dispatch hook (bloom re-scan) - runs after sibling layers are rebuilt.
    this.onApplied?.(this.root);
  }

  /** Register a callback fired at the end of every applyAll (after postDispatch).
   *  Used by the viewer to re-scan selective bloom for rebuilt fire-glow layers. */
  setOnApplied(cb: (root: THREE.Object3D) => void): void {
    this.onApplied = cb;
  }

  tick(dt: number): void {
    for (const effect of this.lifecycle) {
      effect.update?.(dt, this.deps);
    }
  }

  dispose(): void {
    if (this.root && this.baseSnapshot) {
      this.disposeModelResources(this.root, this.baseSnapshot);
    }
    for (const effect of this.lifecycle) effect.dispose?.();
    this.lifecycle = [];
    this.baseSnapshot = null;
    this.root = null;
  }

  private dispatchMaterial(mat: THREE.Material, mesh: THREE.Mesh): THREE.Material {
    // One deterministic dispatch: selectShader picks the single effect that owns
    // this material (on the baked extras.dsts_render.role), and its apply() builds
    // the material from the baked descriptor. No inference, no shim, no flag.
    const effect = selectShader(mat, mesh, this.mode, this.deps);
    // Vanilla glTF material (PBR diagnostic, flame-off fire, hidden outline) when
    // no effect; otherwise the effect's (possibly new) material.
    const result = effect ? effect.apply(mat, mesh, this.deps) : mat;
    const effectName = effect ? effect.effectName : null;
    // Render-state (the `state` stage - cull side / depth / blend the BxDF doesn't own), applied in
    // ONE place. Merge the effect's DECLARED state (what its apply() would once have mutated inline)
    // with the baked `extras.dsts_render` state; the baked half WINS on overlap, reproducing the old
    // "applyRenderState runs after apply" precedence exactly (incl. a baked render_order overriding
    // the fire core's hardcoded 3). Runs for both vanilla and shader materials.
    const declared = getDeclaredState(result);
    applyRenderState(result, { ...declared, ...resolveRecipe(result).state }, mesh);
    // Record the winning effect on the live material so the inspector / debug
    // dump can report which shader owns each mesh (null = vanilla glTF).
    stampSelection(result, effectName);
    return result;
  }

  /**
   * Free every GPU/CPU resource the attached model owns: the dispatched
   * replacement ShaderMaterials, the vanilla glTF base materials, AND - the
   * part three.js leaves to the caller - the textures those base materials
   * reference (embedded atlases + our runtime-composed CanvasTextures). Without
   * the texture pass each switched-away model stays resident and RAM climbs
   * linearly across the roster. The global textures shared across models (env
   * cube, CLUT ramps) live in ShaderMaterial uniforms, not base-material slots,
   * so they're never reached here; they're protected belt-and-suspenders too.
   */
  private disposeModelResources(
    root: THREE.Object3D,
    snapshot: Map<THREE.Mesh, MaterialOrArray>,
  ): void {
    const protect = collectProtectedTextures(this.deps);
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      // Spawned sibling layers are disposed by their owning effect, not here.
      if (!mesh.isMesh || isFireLayerMesh(mesh) || isChrDepthPrepassMesh(mesh)) return;
      collectMaterials(mesh.material, materials); // current (replacement) mats
      collectMaterials(snapshot.get(mesh), materials); // vanilla base mats
    });
    for (const mat of materials) {
      disposeMaterialTextures(mat, protect, textures);
      mat.dispose();
    }
  }
}

/** Add a material (or material array) to `into`, skipping nulls. */
function collectMaterials(mat: MaterialOrArray | undefined, into: Set<THREE.Material>): void {
  if (!mat) return;
  if (Array.isArray(mat)) {
    for (const m of mat) if (m) into.add(m);
  } else {
    into.add(mat);
  }
}

/** Stamp the resolved effect name onto a material's userData for the mesh
 *  inspector / debug dump (null = vanilla glTF, no effect owns the mesh). */
function stampSelection(mat: THREE.Material, name: string | null): void {
  (mat.userData as { resolvedEffect?: string | null }).resolvedEffect = name;
}

function snapshotMaterials(root: THREE.Object3D): Map<THREE.Mesh, MaterialOrArray> {
  const out = new Map<THREE.Mesh, MaterialOrArray>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || isFireLayerMesh(mesh) || isChrDepthPrepassMesh(mesh)) return;
    out.set(mesh, mesh.material);
  });
  return out;
}

function restoreMaterials(root: THREE.Object3D, snapshot: Map<THREE.Mesh, MaterialOrArray>): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || isFireLayerMesh(mesh) || isChrDepthPrepassMesh(mesh)) return;
    const saved = snapshot.get(mesh);
    if (!saved) return;
    mesh.material = saved;
    // Reset `material.visible` to the engine default so visibility-style
    // effects (LashRow, fb anchors) start each applyAll from a known baseline.
    const mats = Array.isArray(saved) ? saved : [saved];
    for (const m of mats) if (m) m.visible = true;
  });
}
