// Fire glow (Layer C of the 3-layer fire composite) - FRAGMENT. Emissive-only, flame-alpha-masked,
// noise-distorted. Never reads the flame RGB for coverage - only its alpha for the shape. Built into
// a ShaderMaterial by fireComposite.ts. Ref: notes/fire-effects.md.
uniform sampler2D uMap;          // flame atlas - sampled for its ALPHA only (shape)
uniform sampler2D uEmissiveMap;  // per-model emissive gradient (the hue)
uniform sampler2D uFireNoise;    // chr_fNNn flow-noise atlas
uniform vec3 uEmissive;          // EmissiveIntensity (rgb tint)
uniform float uEmissiveStrength; // EmissiveSampler (scalar strength)
uniform float uFireTime;         // shared fire clock (viewer advances it)
uniform vec2 uFireScroll;        // ScrollSpeedSet2U (noise scroll velocity)
uniform float uFireDistort;      // warp strength (~0.8)
varying vec2 vUv0;
varying vec2 vUv1;
void main() {
  vec2 noiseUv = vUv1 + fract(uFireTime * uFireScroll);
  vec2 flow = texture2D(uFireNoise, noiseUv).xy - 0.5;
  vec2 flameUv = vUv0 + flow * uFireDistort;
  vec4 flame = texture2D(uMap, flameUv);
  vec4 em = texture2D(uEmissiveMap, vUv0);
  // Hard alpha-test mask (the game's flame.a * em.a >= 0.5 ? 1 : 0).
  float a = flame.a * em.a;
  if (a < 0.5) discard;
  // Hue from the per-model FLAME RGB, scaled by EmissiveSampler (see notes/fire-effects.md).
  vec3 color = flame.rgb * uEmissiveStrength;
  gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
}
