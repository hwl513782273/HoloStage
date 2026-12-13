// Fire glow (Layer C of the 3-layer fire composite) - VERTEX. A standalone program (not composed):
// three-owned skinning under USE_SKINNING, passes uv0 + the noise uv1, with a billboard branch under
// FIRE_GLOW_BILLBOARD. Built into a ShaderMaterial by fireComposite.ts. Ref: notes/fire-effects.md.
#include <common>
#include <skinning_pars_vertex>
varying vec2 vUv0;
varying vec2 vUv1;
#ifdef FIRE_GLOW_BILLBOARD
uniform vec3 uBillboardOrigin;
uniform vec3 uBillboardScale;
uniform mat4 uBillboardFrame;
#endif
void main() {
  vUv0 = uv;
  vUv1 = uv1;
#ifdef FIRE_GLOW_BILLBOARD
  // Billboarded owner (fb_02): rebuild the quad on the camera basis at the attach bone (same as the
  // ChrCel billboard branch) so the glow halo stays glued to the camera-facing ring.
  vec3 objQuad = (uBillboardFrame * vec4(position, 1.0)).xyz;
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 camFwd   = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  vec3 rotated = camRight * objQuad.x + camUp * objQuad.y + camFwd * objQuad.z;
  gl_Position = projectionMatrix * viewMatrix
    * vec4(uBillboardOrigin + rotated * uBillboardScale, 1.0);
#else
  vec3 objectNormal = vec3(0.0, 0.0, 1.0);
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  vec3 transformed = position;
  #include <skinning_vertex>
  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
#endif
}
