// Wing-scroll feature - FRAGMENT (GraceNovamon wing). Two additive chr604a04em overlay layers
// over the base atlas, each at the mesh UV + its own time-scroll.
uniform sampler2D uWingOverlay;  // chr604a04em overlay atlas (sampled twice)
uniform float uWingTime;         // shared fire clock (viewer advances it)
uniform vec2 uWingScroll1;       // overlay layer 1 scroll velocity (ScrollSpeedSet2U)
uniform vec2 uWingScroll2;       // overlay layer 2 scroll velocity (ScrollSpeedSet3U)
uniform float uWingStrength;     // per-layer additive weight (OverlayStrength3)
uniform float uWingTile;         // overlay UV tiling (repeat count across the wing UV)

// Two additive chr604a04em layers over the base body atlas, each at the mesh UV + its own
// time-scroll, weighted by its own alpha x strength (RE draw 547).
vec4 wingScrollComposite(vec4 tex) {
  vec2 wingBase = vChrUv * uWingTile; // tile the overlay smaller than the base atlas
  vec4 w1 = texture2D(uWingOverlay, wingBase + fract(uWingTime * uWingScroll1));
  vec4 w2 = texture2D(uWingOverlay, wingBase + fract(uWingTime * uWingScroll2));
  tex.rgb += w1.rgb * (w1.a * uWingStrength);
  tex.rgb += w2.rgb * (w2.a * uWingStrength);
  return tex;
}
