// Per-vertex COLOR modulation - FRAGMENT. Multiplies the tinted diffuse by the vertex colour
// (fb_02, RGB + ALPHA; the alpha also feeds dither coverage). chr805 degammas the RGB first (the
// _gamma variant picks vertexColorTintGamma). Shared by the vertex_color / vertex_color_gamma
// features - only one is ever active, so the unused tint fn folds away. Ref: dsts-re-appendix.md.
varying vec4 vChrColor;
uniform float uVertexColorGamma;  // degamma exponent on vChrColor.rgb (chr805)

vec4 vertexColorTint(vec4 base) {
  return base * vChrColor;
}

// chr805 degammas the RGB first (pow), passing alpha through. The engine writes its shader output
// to the screen with no encode, so the degamma'd tint is a DISPLAY-space value; our pipeline is
// linear with an sRGB encode at the end, which would cancel the degamma back out. Decode it the
// way three decodes the sRGB albedo atlases so it reaches the screen as the engine's value.
vec4 vertexColorTintGamma(vec4 base) {
  vec3 tint = sRGBTransferEOTF(vec4(pow(vChrColor.rgb, vec3(uVertexColorGamma)), 1.0)).rgb;
  return base * vec4(tint, vChrColor.a);
}
