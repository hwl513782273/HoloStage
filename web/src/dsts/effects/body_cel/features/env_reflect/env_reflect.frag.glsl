// env-reflect feature - FRAGMENT. Hard-light composites a chr_env cube reflection over the lit
// colour, masked by the metallic channel. Gem bucket only. Ref: chr-cel-shader-reference.md.
uniform samplerCube uEnvCube;
uniform sampler2D uReflectMask;
uniform float uReflectIntensity;
uniform float uReflectStrength;

vec3 envReflect(vec3 color) {
  vec3 litColor = color;
  // Reflect off the GEOMETRIC normal, NOT the normal-map-perturbed N: the small env cube
  // aliases into speckle when steered by the high-res normal map (see ref doc).
  vec3 R = reflect(-normalize(vViewDirW), normalize(vWorldNormal)); // world-space
  // The mask is the body a01m, sampled on the body UV even where the diffuse rides another set.
  float metallic = texture2D(uReflectMask, vBodyUv).b;
  // Fixed to the view like the lighting rig, so orbiting and turning the model match.
  vec3 reflLayer = textureCube(uEnvCube, mat3(viewMatrix) * R).rgb * metallic * uReflectIntensity;
  vec3 blended = chrHardLight(litColor, reflLayer);
  // strength*hardLight + lit*(1 - metallic*strength); metallic 0 -> lit unchanged.
  return uReflectStrength * blended + litColor * (1.0 - metallic * uReflectStrength);
}
