// BillboardEffect - feeds a camera-facing billboard's attach-bone transform.
//
// Some effect meshes (Apollomon's fb_02 head-fireball ring) are drawn by a vertex
// program that maps the object quad onto a CAMERA basis anchored at an attach bone,
// scaled by the bone's world axes (RE: vp 0xcef1bb79; notes/fb01-fireball-recipe.md).
// The ChrCel/glow vertex shaders reproduce that under CHR_HAS_BILLBOARD, but they
// need the bone's LIVE world position + scale - which cannot be reconstructed
// in-shader on the meshopt-quantized glb (the bind chain's ~1e4 scale only cancels
// through three's full skin->modelView pipeline). So the extractor bakes the
// attach-bone index (`dsts_render.billboard.bone`, an index into the skin's joints)
// and this effect writes `skeleton.bones[bone].matrixWorld`'s origin + scale into the
// material's uBillboardOrigin / uBillboardScale uniforms every frame.
//
// It also writes uBillboardFrame, the frame the shader lays the quad out in: the
// mesh's world transform with the model root's PARENT chain divided out, so it holds
// the glb's own node transforms but nothing the viewer stacks above the model. The
// game maps the object-space quad straight onto the camera basis; a whole-model
// rotation (the Field Guide turntable) must not reach the quad, or the card turns
// with the model instead of facing the camera.
//
// A pure lifecycle effect: it never dispatches a material (apply is a no-op). The
// composite sibling layers billboard for free - Layer A shares the base material's
// uniform objects, and FireCompositeEffect hands the glow layer the same references -
// so updating the base material's uniforms moves the whole fb_02 stack together.
//
// It also keeps each card's bounding sphere on the quad the shader actually draws.
// three sorts transparent objects by that sphere's center, which it would otherwise
// compute once from the raw skinned quad - nowhere near the animated, camera-turned
// card - so overlapping translucent cards would blend in a stale order. Because every
// card lies in a plane parallel to the view, sorting on the live center reproduces
// the engine's per-pixel depth test exactly.

import * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import { getDstsBillboard } from '@shaders/shaderRegistry';

type ShaderMat = THREE.ShaderMaterial & { uniforms: Record<string, THREE.IUniform> };

interface Billboard {
  bone: THREE.Bone;
  mesh: THREE.Mesh;
  mat: ShaderMat;
  /** Center + radius of the raw quad in `position` space, before uBillboardFrame. */
  quadCenter: THREE.Vector3;
  quadRadius: number;
}

const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _parentInverse = new THREE.Matrix4();
const _camBasis = new THREE.Matrix3();
const _center = new THREE.Vector3();
const _meshInverse = new THREE.Matrix4();

export class BillboardEffect implements MaterialEffect {
  readonly effectName = EffectName.Billboard;

  private billboards: Billboard[] = [];
  private root: THREE.Object3D | null = null;

  // Never selected by `selectShader`; satisfies the contract only.
  apply(mat: THREE.Material): THREE.Material {
    return mat;
  }

  postDispatch(root: THREE.Object3D, _enabled: boolean, deps: EffectDeps): void {
    this.billboards = [];
    this.root = root;
    root.traverse((obj) => {
      const mesh = obj as THREE.SkinnedMesh;
      if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.material) return;
      const mat = mesh.material as ShaderMat;
      // Gate on the billboard uniforms actually being present (chrCel only adds them
      // when the mesh is skinned AND carries the baked descriptor) so a non-skinned
      // or non-billboard material is never touched.
      const u = mat.uniforms;
      if (!u?.uBillboardOrigin || !u.uBillboardScale || !u.uBillboardFrame) return;
      // Attach-bone index: the baked descriptor, or - for a mesh billboarded via
      // compose.billboard with no bake (parallelmon core02) - the bone chrCel resolved
      // from the skin and stamped on userData.
      const boneIdx =
        getDstsBillboard(mat)?.bone ?? (mesh.userData as { billboardBone?: number }).billboardBone;
      const bone = boneIdx != null ? mesh.skeleton?.bones[boneIdx] : undefined;
      if (!bone) return;
      const geom = mesh.geometry;
      if (!geom.boundingBox) geom.computeBoundingBox();
      const box = geom.boundingBox ?? new THREE.Box3();
      const quadCenter = box.getCenter(new THREE.Vector3());
      const quadRadius = box.getSize(new THREE.Vector3()).length() / 2;
      this.billboards.push({ bone, mesh, mat, quadCenter, quadRadius });
    });
    // Seed the uniforms so a paused first frame (before the render loop ticks) is
    // already camera-correct.
    this.update(0, deps);
  }

  update(_dt: number, deps: EffectDeps): void {
    deps.camera.updateMatrixWorld();
    // The shader lays the quad out on the camera basis: right/up/forward are the
    // camera's world axes, i.e. the rotation columns of its world matrix.
    _camBasis.setFromMatrix4(deps.camera.matrixWorld);
    const parent = this.root?.parent;
    if (parent) {
      parent.updateWorldMatrix(true, false);
      _parentInverse.copy(parent.matrixWorld).invert();
    } else {
      _parentInverse.identity();
    }
    for (const b of this.billboards) {
      // Force the attach bone's world matrix current from its parents (the mixer has
      // set the bones' LOCAL matrices this frame; three's own updateMatrixWorld runs
      // at render time, so recompute here to avoid a one-frame lag).
      b.bone.updateWorldMatrix(true, false);
      _pos.setFromMatrixPosition(b.bone.matrixWorld);
      _scale.setFromMatrixScale(b.bone.matrixWorld);
      (b.mat.uniforms.uBillboardOrigin.value as THREE.Vector3).copy(_pos);
      (b.mat.uniforms.uBillboardScale.value as THREE.Vector3).copy(_scale);
      b.mesh.updateWorldMatrix(true, false);
      const frame = b.mat.uniforms.uBillboardFrame.value as THREE.Matrix4;
      frame.multiplyMatrices(_parentInverse, b.mesh.matrixWorld);
      this.updateBounds(b, frame);
    }
  }

  // Mirror billboardPlace() (world = origin + camBasis * quad * scale) for the quad's
  // center, then store it in the mesh's local space, where three reads
  // object.boundingSphere.
  private updateBounds(b: Billboard, frame: THREE.Matrix4): void {
    _center
      .copy(b.quadCenter)
      .applyMatrix4(frame)
      .applyMatrix3(_camBasis)
      .multiply(_scale)
      .add(_pos);
    const mesh = b.mesh as THREE.Mesh & { boundingSphere?: THREE.Sphere | null };
    mesh.boundingSphere ??= new THREE.Sphere();
    _meshInverse.copy(b.mesh.matrixWorld).invert();
    mesh.boundingSphere.center.copy(_center).applyMatrix4(_meshInverse);
    const frameScale = frame.getMaxScaleOnAxis() * Math.max(_scale.x, _scale.y, _scale.z);
    mesh.boundingSphere.radius =
      (b.quadRadius * frameScale) / b.mesh.matrixWorld.getMaxScaleOnAxis();
  }

  dispose(): void {
    this.billboards = [];
    this.root = null;
  }
}
