// Additive wet-eye highlight - VERTEX. One static program (the roster carries a single
// real permutation): skinning rides three's own USE_SKINNING chunks; the COLOR_0 crop
// alpha defaults to 1 via the material's defaultAttributeValues when a mesh lacks it.

#include <common>
#include <skinning_pars_vertex>

attribute vec4 color; // COLOR_0 - defaults to (1,1,1,1) when the mesh carries none

varying vec2 vEyeUv;
varying vec3 vViewNormal;
varying vec3 vViewPos;
varying float vEyeColorA;

void main() {
  vEyeUv = uv;              // authored TEXCOORD_0 - only the b01m expression mask samples it
  vEyeColorA = color.a;     // COLOR_0 alpha crop weight (1.0 when absent -> no-op)

  vec3 objectNormal = normalize(normal);
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  vec3 transformed = position;
  #include <skinning_vertex>

  vViewNormal = normalize(normalMatrix * objectNormal);
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  vViewPos = -mvPosition.xyz; // surface -> camera (three matcap convention)
  gl_Position = projectionMatrix * mvPosition;
}
