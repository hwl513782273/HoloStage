// Gallantmon (X) sword-energy (eff) cluster - FRAGMENT. Scrolls the base particle sprite so the
// spark shapes flow along the blade/hilt.
uniform float uEffTime;          // shared fire clock (viewer advances it)
uniform vec2 uEffScroll;         // base particle scroll velocity (ScrollSpeedSet)

vec2 effScrollUv(vec2 uv) {
  return uv + fract(uEffTime * uEffScroll);
}
