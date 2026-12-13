// Camera-facing billboard (fb_02) feature - VERTEX. The attach bone's LIVE world transform, fed
// per-frame by BillboardEffect from skeleton.bones[dsts_render.billboard.bone].matrixWorld (bone
// reconstruction in-shader can't survive the meshopt bind chain). Origin = bone world position,
// scale = bone world per-axis scale. The quad itself is laid out in uBillboardFrame (the mesh's
// transform within the model), never modelMatrix: a viewer transform above the model (the
// turntable spin) would otherwise rotate the quad off the camera basis.
uniform vec3 uBillboardOrigin;
uniform vec3 uBillboardScale;
uniform mat4 uBillboardFrame;

// Places the vertex on the camera basis at the attach bone (game vp 0xcef1bb79): writes
// gl_Position and vWorldNormal, returns the world position. The mesh's own per-vertex normal goes
// through the same basis as the position, so a card's authored normal spread survives and its
// front faces the camera.
vec4 billboardPlace() {
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 camFwd   = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  vec3 objQuad = (uBillboardFrame * vec4(position, 1.0)).xyz;
  vec3 rotated = camRight * objQuad.x + camUp * objQuad.y + camFwd * objQuad.z;
  vec4 worldPos = vec4(uBillboardOrigin + rotated * uBillboardScale, 1.0);
  vec4 mvPosition = viewMatrix * worldPos;
  gl_Position = projectionMatrix * mvPosition;
  // Inverse-transpose: the frame carries the glb node scale.
  vec3 objNormal = transpose(inverse(mat3(uBillboardFrame))) * normal;
  vWorldNormal = normalize(camRight * objNormal.x + camUp * objNormal.y + camFwd * objNormal.z);
  return worldPos;
}
