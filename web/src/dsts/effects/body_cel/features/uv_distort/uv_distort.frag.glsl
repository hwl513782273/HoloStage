// Fire flame-boil (uv-distort) feature - FRAGMENT. Warps the flame diffuse UV by scrolling
// flow-noise, then composites layer B (opaque ordered-dither core) vs A (soft alpha-blend body)
// on uFireBlend. The dither threshold is the core's shared screen door. Ref: fire-effects.md.
uniform sampler2D uFireNoise;    // chr_fNNn flow-noise atlas (Bumpiness slot)
uniform float uFireTime;         // shared fire clock (viewer advances it)
uniform vec2 uFireScroll;        // ScrollSpeedSet2U - noise-layer scroll velocity
uniform float uFireDistort;      // warp strength (fragment cb0, ~0.8)
uniform float uFireBlend;        // 0 = opaque core (B, alpha-test), 1 = soft body (A)
varying vec2 vFireNoiseUv;

// Warp the flame diffuse UV by the scrolling flow-noise so the toon-banded flame morphs.
vec2 fireWarpUv(vec2 uv) {
  vec2 fireNoiseUv = vFireNoiseUv + fract(uFireTime * uFireScroll);
  vec2 fireFlow = texture2D(uFireNoise, fireNoiseUv).xy - 0.5;
  return uv + fireFlow * uFireDistort;
}

// Fire alpha = flame.a x emissive.a (emA) x DiffuseAlpha.w. uFireBlend 0 = opaque core, masked by
// the 4x4 ordered-dither screen door (NOT a hard cutoff); 1 = soft alpha-blend body. Returns it.
float fireCoverage(float alpha, float emA) {
  float fireAlpha = alpha * emA;
  if (uFireBlend < 0.5 && fireAlpha < screenDoorThreshold()) discard;
  return fireAlpha;
}

// Opaque core (uFireBlend 0) outputs alpha 1; the soft body / any BLEND fire mesh outputs the real
// fire alpha so it reads translucent.
float fireFinalAlpha(float fireAlpha) {
  return (uFireBlend < 0.5 && uAlphaBlend < 0.5) ? 1.0 : fireAlpha;
}
