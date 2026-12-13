import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { textureIndexForImageName } from '@shaders/inputs/glbImages';

// The global engine reflection cubemap (128x128 BC1_SRGB, same across every
// chr). The extractor bakes the 6 faces into every glb (images `chr_env_px ...
// _nz`), so the viewer builds the cube from whichever model is loaded - no
// network fetch, no shared singleton. The faces are byte-identical across the
// roster, but keeping the load per-model means each model is a clean,
// self-contained render that never reuses a previously-loaded model's textures.

const FACE_IMAGE_NAMES = [
  'chr_env_px',
  'chr_env_nx',
  'chr_env_py',
  'chr_env_ny',
  'chr_env_pz',
  'chr_env_nz',
] as const;

/** Build the reflection cubemap from the faces baked into `gltf`. Resolves to
 *  null when the glb carries no baked faces (a foreign or pre-bake model) - the
 *  caller warns and the model renders without reflection. The returned
 *  CubeTexture is per-model and owned by the viewer: dispose it on model switch
 *  (see `clearModel`). The six source face textures are decoded only to seed the
 *  cube's images, so they're disposed here - nothing else references them (they
 *  aren't bound to any material), and disposing a THREE.Texture leaves its
 *  `.image` intact for the cube. */
export async function chrEnvFromGltf(gltf: GLTF): Promise<THREE.CubeTexture | null> {
  const indices = FACE_IMAGE_NAMES.map((name) => textureIndexForImageName(gltf, name));
  if (indices.some((i) => i === null)) return null;
  const faces = (await Promise.all(
    indices.map((i) => gltf.parser.getDependency('texture', i as number)),
  )) as THREE.Texture[];
  const cube = new THREE.CubeTexture(faces.map((t) => t.image));
  cube.colorSpace = THREE.SRGBColorSpace;
  cube.needsUpdate = true;
  for (const face of faces) face.dispose();
  return cube;
}
