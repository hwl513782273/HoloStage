// Jet-flame feature - FRAGMENT (MachGaogamon e_505/e_515). Colour is the emissive gradient alone
// (color_black mode); the baseColor is the flame SHAPE taken as alpha, scrolled vertically, then a
// reverse-fresnel falloff for the coverage. Ref: chr-cel-shader-reference.md + dsts-re-appendix.md.
uniform float uFlameTime;        // shared fire clock (viewer advances it)
uniform float uFlameScroll;      // vertical mask-scroll velocity (approximates OffsetSet1U)
uniform float uFlameFresnelSub;  // ReverseFresnelSub  (fp cb0[3].x)
uniform float uFlameFresnelRange;// ReverseFresnelRange (fp cb0[3].y)

// The flame SHAPE (uMap.a) scrolls vertically; the colour gradient is sampled static.
vec2 flameWarpUv(vec2 uv) {
  return uv + vec2(0.0, fract(uFlameTime * uFlameScroll));
}

// alpha = mask.a x DiffuseAlpha.w x reverse-fresnel (opaque head-on, soft at grazing angles).
// N,V computed here since the unlit colour branch skipped them. Feeds the dither-blend screen door.
float flameCoverage(float alpha) {
  vec3 Nf = normalize(vWorldNormal);
  vec3 Vf = normalize(vViewDirW);
  float ndotvF = max(dot(Nf, Vf), 0.0);
  return alpha * flameFresnel(ndotvF, uFlameFresnelSub, uFlameFresnelRange, 0.0);
}
