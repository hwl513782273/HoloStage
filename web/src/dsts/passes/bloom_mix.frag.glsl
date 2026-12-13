uniform sampler2D baseTexture;
uniform sampler2D bloomTexture;
uniform float haloHoldout;
varying vec2 vUv;
void main() {
  vec4 base = texture2D(baseTexture, vUv);
  vec4 bloom = texture2D(bloomTexture, vUv);
  // Derive halo opacity from bloom brightness so the glow reads over a
  // transparent background without forcing the whole frame opaque.
  float haloA = clamp(max(bloom.r, max(bloom.g, bloom.b)), 0.0, 1.0);
  // Hold-out matte multiplies the halo's alpha by the subject coverage
  // (base.a), so the glow shows where something is behind it but is held
  // out over empty background - the standard "premultiply by matte" move.
  // Off (default), the halo adds alpha everywhere, matching the screen.
  float a = haloHoldout > 0.5 ? base.a * (1.0 + haloA) : base.a + haloA;
  gl_FragColor = vec4(base.rgb + bloom.rgb, clamp(a, 0.0, 1.0));
}
