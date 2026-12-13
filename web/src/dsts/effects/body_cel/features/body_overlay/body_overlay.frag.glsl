// Body-decal overlay feature - FRAGMENT. Layer 2 (UV1) composited over the base diffuse. add vs
// lerp is baked per-program but UNIFORM-driven (uOverlayLerp folds both into one MAD, so they
// share one compiled program). Ref: chr-cel-shader-reference.md.
uniform sampler2D uBodyOverlay;
uniform float uOverlayStrength;
uniform float uOverlayLerp;    // combine mode: 1 = lerp (mix), 0 = additive
uniform vec2 uOverlayScroll;   // UV1-layer scroll velocity (ScrollSpeedSet2U); [0,0] = static
uniform float uOverlayTime;    // shared clock; frac(uOverlayTime*uOverlayScroll) offsets the layer
varying vec2 vOverlayUv;

// Layer 2 over the base diffuse, weighted by its own alpha x OverlayStrength. One MAD:
// lerp = tex*(1-ovW)+ov*ovW (uOverlayLerp 1), add = tex+ov*ovW (0). UV1 scrolls by frac(time*Set2U).
vec4 overlayComposite(vec4 tex) {
  vec4 ov = texture2D(uBodyOverlay, vOverlayUv + fract(uOverlayTime * uOverlayScroll));
  float ovW = ov.a * uOverlayStrength;
  tex.rgb = tex.rgb * (1.0 - ovW * uOverlayLerp) + ov.rgb * ovW;
  return tex;
}
