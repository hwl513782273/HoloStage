// body_cel VERTEX core: three's skin/shadow pars + the seam varyings every feature reads.
// The skin/normal/MVP/worldpos/shadow spine stays INLINE in main() (three's #include chunks
// reference magic locals - objectNormal, transformed, transformedNormal, worldPosition - in
// main scope); each vertex feature is a `void <feature>Vert()` node the composer calls.
#include <common>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
varying vec2 vChrUv;
varying vec2 vBodyUv;   // raw UV0, the body atlas UV (vChrUv follows the diffuse's own channel)
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vViewDirW;
