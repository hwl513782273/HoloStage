// Normal-map feature - FRAGMENT. Perturbs the shading normal in world space via the authored
// TBN. NORMAL_MAP_FLIP / TANGENT_W_SIGN are the sign-convention consts (core/constants.glsl).
// Sampling and perturbing are separate steps so a feature can adjust the decoded tangent-space
// normal in between (the eye-overlay body blend).
uniform sampler2D uNormalMap;
uniform vec2 uNormalScale;
varying vec3 vWorldTangent;
varying float vTangentW;

// The tangent-space normal, decoded and scaled.
vec3 normalMapSample() {
  vec3 mapN = texture2D(uNormalMap, vChrUv).xyz * 2.0 - 1.0;
  mapN.xy *= uNormalScale;
  return mapN;
}

vec3 normalMapPerturb(vec3 N, vec3 mapN) {
  mapN.y *= NORMAL_MAP_FLIP;
  vec3 T = normalize(vWorldTangent - dot(vWorldTangent, N) * N);
  vec3 B = cross(N, T) * (vTangentW * TANGENT_W_SIGN);
  return normalize(mat3(T, B, N) * mapN);
}
