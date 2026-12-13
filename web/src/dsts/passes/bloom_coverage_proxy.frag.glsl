uniform sampler2D uEmis;      // emissive atlas (sRGB)
uniform sampler2D uCoverage;  // diffuse texture - its ALPHA is the coverage
uniform vec3 uEmisColor;      // emissive x emissiveIntensity (linear)
uniform float uAlphaTest;     // cutout threshold (COVERAGE_OPAQUE only)
varying vec2 vUv;
// Match three's exact sRGB EOTF so the halo hue matches the opaque proxies.
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
void main() {
  float cov = texture2D(uCoverage, vUv).a;
  vec3 emis = srgbToLinear(texture2D(uEmis, vUv).rgb) * uEmisColor;
#ifdef COVERAGE_OPAQUE
  // MASK cutout (alpha-test): discard below the coverage threshold so holes write
  // no depth (occlude nothing), and output an OPAQUE emissive - the bloom follows the
  // diffuse cutout (e.g. hair strands), not the broadly-opaque emissive atlas.
  if (cov < uAlphaTest) discard;
  gl_FragColor = vec4(emis, 1.0);
#else
  // BLEND: the halo carries the soft diffuse coverage as its alpha (centarumon nuno).
  gl_FragColor = vec4(emis, cov);
#endif
}
