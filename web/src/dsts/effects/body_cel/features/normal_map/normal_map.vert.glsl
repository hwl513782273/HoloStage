// Normal-map feature - VERTEX. World-space TBN passthrough for the fragment's tangent-space
// perturbation. Present when the material binds a01n AND the mesh carries the authored TANGENT.
varying vec3 vWorldTangent;
varying float vTangentW;

// Game-authored tangent (xyz + handedness w).
vec3 normalMapTangent() {
  return vec3(tangent.xyz);
}

void normalMapWorldTangent(vec3 objectTangent) {
  vWorldTangent = normalize(mat3(modelMatrix) * objectTangent);
  vTangentW = tangent.w;
}
