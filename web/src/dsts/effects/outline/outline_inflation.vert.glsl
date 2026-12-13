// Inverted-hull outline shell expansion - a standalone ShaderMaterial vertex program (compiled by
// OutlineInflationEffect). Ref: notes/dsts-re-appendix.md.
//
// DSTS chrs ship a duplicate body (material `ouline` - Bandai typo) with inward normals; the game
// pushes each vertex along the object-space normal, which collapses the outline to ~0 at
// camera-facing convex edges. We deliberately improve on it: expand in CLIP space along the
// view-space normal's screen projection, scaled by gl_Position.w so the offset is a constant NDC
// fraction (fixed screen width, no edge gaps - Xrd/Persona-style).
//
// The skinned view-space normal (`transformedNormal`) + skinned clip position (`gl_Position`) come
// from three's own vertex ShaderChunks in the standard dependency order, so the result is identical
// to the former MeshStandardMaterial clone - correct under animation. USE_SKINNING is defined
// per-mesh by the effect; without it the skin chunks expand to nothing.
#include <common>
#include <skinning_pars_vertex>

uniform float outlineThickness;

void main() {
  // View-space normal (skinned): beginnormal -> skinbase/skinnormal -> defaultnormal.
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>

  // Clip position (skinned): begin_vertex -> skinning -> project_vertex.
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>

  // transformedNormal is the skinned VIEW-space normal (points inward on the hull), so expand along
  // its screen projection; the aspect correction + * gl_Position.w keep an even, depth-constant NDC
  // line width.
  vec2 screenN = transformedNormal.xy;
  float screenLen = length(screenN);
  if (screenLen > 1e-5) {
    screenN /= screenLen;
    float aspect = projectionMatrix[1][1] / projectionMatrix[0][0];
    screenN.x /= aspect;
    gl_Position.xy -= screenN * outlineThickness * gl_Position.w;
  }
}
