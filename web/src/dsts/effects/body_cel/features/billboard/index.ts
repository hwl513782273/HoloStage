import * as THREE from 'three';
import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';
import vert from './billboard.vert.glsl?raw';

// Camera-facing billboard (fb_02). Fills the `place` phase with billboardPlace() (see
// billboard.vert.glsl), so the core default placement drops.
export const billboard: BodyCelFeature = {
  key: 'billboard',
  active: (d) => d.hasBillboard,
  // Needs the skin matrix for the bone transform (fb_02 is always a SkinnedMesh).
  defines: () => ({ CHR_HAS_BILLBOARD: '', USE_SKINNING: '' }),
  // Attach-bone world transform, written every frame by BillboardEffect. Seeded neutral so a
  // pre-update render is sane; shared by-reference into the composite sibling layers.
  uniforms: () => ({
    uBillboardOrigin: { value: new THREE.Vector3(0, 0, 0) },
    uBillboardScale: { value: new THREE.Vector3(1, 1, 1) },
    uBillboardFrame: { value: new THREE.Matrix4() },
  }),
  vertex: withOps([{ phase: 'place', code: 'vec4 worldPos = billboardPlace();' }], vert),
};
