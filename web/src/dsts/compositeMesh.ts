// Composite-overlay meshes: a generic contract for effects that SPAWN extra meshes
// alongside a model mesh (extra render passes / overlays sharing the owner's
// geometry). Today only FireCompositeEffect does this (its A/C fire layers), but the
// contract is effect-agnostic so any future spawner gets the same UX for free.
//
// An overlay tags itself `userData.compositeOwner = <the owner mesh>`. Two behaviors
// then treat the composite as ONE mesh:
//   - the inspect picker resolves a clicked overlay to its owner (so the readout
//     shows the real mesh, never an "unnamed" spawned pass), and
//   - hiding the owner cascades to its overlays (one hide clears the whole stack).
//
// The owner is a plain model mesh (no compositeOwner tag); overlays reference it.

import type * as THREE from 'three';

interface CompositeUserData {
  compositeOwner?: THREE.Object3D;
}

/** The mesh this object is a spawned overlay of, or null if it is not an overlay. */
function compositeOwnerOf(obj: THREE.Object3D): THREE.Object3D | null {
  return (obj.userData as CompositeUserData).compositeOwner ?? null;
}

/** Resolve an object to the mesh it should be treated AS: its composite owner if it
 *  is a spawned overlay, else itself. Used by the inspect picker. */
export function resolveCompositeOwner(obj: THREE.Object3D): THREE.Object3D {
  return compositeOwnerOf(obj) ?? obj;
}

/** Run `fn` for every overlay under `root` owned by `owner`. Used to cascade the
 *  owner's visibility (or any per-owner op) to its spawned overlays. */
export function forEachCompositeChild(
  root: THREE.Object3D,
  owner: THREE.Object3D,
  fn: (child: THREE.Object3D) => void,
): void {
  root.traverse((obj) => {
    if (compositeOwnerOf(obj) === owner) fn(obj);
  });
}
