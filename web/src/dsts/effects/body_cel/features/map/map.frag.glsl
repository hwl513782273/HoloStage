// Diffuse map feature - FRAGMENT. The sampler + the base fetch on the (feature-warped) UV.
uniform sampler2D uMap;
vec4 coreSampleBase(vec2 uv) {
  return texture2D(uMap, uv);
}
