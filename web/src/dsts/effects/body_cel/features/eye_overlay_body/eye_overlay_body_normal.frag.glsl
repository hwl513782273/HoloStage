// Eye-overlay body normal feature - FRAGMENT. The normal twin of eyeOverlayOverBody: the baked
// overlay normal carries its coverage in alpha, and the uncovered remainder takes the body a01n on
// UV0, decoded the way a body mesh decodes its own normal map (glTF scale 1), so it matches the
// body around it. Blended in tangent space, before the TBN perturbation.
uniform sampler2D uEyeBodyNormalMap;

vec3 eyeOverlayBodyNormal(vec3 overlayN) {
  vec3 bodyN = texture2D(uEyeBodyNormalMap, vBodyUv).xyz * 2.0 - 1.0;
  float coverage = texture2D(uNormalMap, vChrUv).a;
  return mix(bodyN, overlayN, coverage);
}
