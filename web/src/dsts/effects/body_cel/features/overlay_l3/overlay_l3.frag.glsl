// Body-decal overlay feature - FRAGMENT, layer 3. Reads the DIFFUSE UV (vChrUv), so it needs no
// varying of its own. Composited on top of layer 2 (ascending layer order), same MAD.
uniform sampler2D uOverlayL3;
uniform float uOverlayL3Strength;
uniform float uOverlayL3Lerp;  // combine mode: 1 = lerp (mix), 0 = additive

vec4 overlayCompositeL3(vec4 tex) {
  vec4 ov2 = texture2D(uOverlayL3, vChrUv);
  float ov2W = ov2.a * uOverlayL3Strength;
  tex.rgb = tex.rgb * (1.0 - ov2W * uOverlayL3Lerp) + ov2.rgb * ov2W;
  return tex;
}
