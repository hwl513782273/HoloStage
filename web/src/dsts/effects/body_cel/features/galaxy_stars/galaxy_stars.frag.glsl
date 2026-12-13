// Galaxy-portal (galaxy-stars) feature - FRAGMENT. OVERRIDES the diffuse UV with the screen-space
// (NDC) star UV + a slow scroll, so the mesh reads as a window into a fixed starfield (map wraps).
uniform float uStarTime;         // shared fire clock (viewer advances it)
uniform vec2 uStarScroll;        // screen-space scroll velocity (ScrollSpeedSet2U)
uniform float uStarScale;        // NDC->star-UV tiling (1 = game-faithful density)
varying vec2 vStarUv;            // per-vertex NDC, perspective-interpolated

vec2 galaxyStarUv() {
  return vStarUv * uStarScale + fract(uStarTime * uStarScroll);
}
