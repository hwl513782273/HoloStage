// Additive wet-eye highlight - FRAGMENT. A view-space sphere-map matcap (e01h), cropped
// to the iris. One static program: the matcap is always bound; the b01m expression mask
// is always sampled (a white 1x1 dummy stands in when a model has none -> .g = 1, a
// no-op); and the COLOR_0 crop defaults to 1 when a mesh lacks the attribute.
//
// KNOWN DIVERGENCE from the engine: it scales the b01m green by a per-material gain
// (cb0[1198].x, ~3.222 global - dsts-re-appendix.md); until that's recovered we fold in
// COLOR_0.a as a stand-in tightening.

uniform sampler2D uMatcap;      // e01h view-space shine atlas (alpha swizzled to RGB at load)
uniform vec2 uMatcapTilt;       // per-eye cb0[7].xy art-tilt (0 = none, the shipped default)
uniform sampler2D uEyeMask;     // b01m expression mask (white 1x1 dummy when absent)
uniform vec2 uEyeMaskOffset;    // expression-row offset into the 4-row mask atlas

varying vec2 vEyeUv;
varying vec3 vViewNormal;
varying vec3 vViewPos;
varying float vEyeColorA;

// Sphere-map matcap UV: reflect the camera->surface ray about N, apply the per-eye tilt,
// project. N is reflect-internal (not consumed downstream).
vec2 eyeReflectUv() {
  vec3 N = normalize(vViewNormal);
  vec3 viewDir = normalize(vViewPos);          // surface -> camera
  vec3 r = reflect(-viewDir, N);
  // Per-eye tilt rotates the reflection vector; identity when uMatcapTilt is 0.
  {
    float sy = sin(uMatcapTilt.y), cy = cos(uMatcapTilt.y);
    float sx = sin(uMatcapTilt.x), cx = cos(uMatcapTilt.x);
    float rx = r.x * cy - r.z * sy;
    float tz = r.x * sy + r.z * cy;
    r = vec3(rx, r.y * cx + tz * sx, -r.y * sx + tz * cx);
  }
  float m = 2.0 * sqrt(r.x * r.x + r.y * r.y + (r.z + 1.0) * (r.z + 1.0));
  return r.xy / m + 0.5;
}

void main() {
  vec3 shine = texture2D(uMatcap, eyeReflectUv()).rgb;

  // Crop the additive contribution: b01m expression mask (green) x COLOR_0 alpha. Closed
  // expression rows are zero, so the shine vanishes on closed eyes.
  float eyeCrop = texture2D(uEyeMask, vEyeUv + uEyeMaskOffset).g * vEyeColorA;

  gl_FragColor = vec4(max(shine, vec3(0.0)), eyeCrop);
}
