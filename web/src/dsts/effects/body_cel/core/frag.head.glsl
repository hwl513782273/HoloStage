// body_cel FRAGMENT core: shared helper functions, the seam uniforms/varyings, and the
// always-present colour-mode producers + default screen door. The math-SSOT constants are
// declared ahead of this block (core/constants.glsl); feature GLSL is emitted after it, and
// the composer-owned main() calls into all of it. Mechanism + RenderDoc provenance:
// notes/chr-cel-shader-reference.md.

// acos(x) approximation, and the toon-ramp lookup coord from NdotL.
float acosApprox(float x) {
  float ax = abs(x);
  float s = sqrt(max(0.0, 1.0 - ax));
  float p = ((ACOS_C3 * ax + ACOS_C2) * ax + ACOS_C1) * ax + ACOS_C0;
  float q = s * p;
  return x < 0.0 ? (3.14159265 - q) : q;
}

float toonRampU(float ndotl) {
  float wrap = 1.0 - acosApprox(clamp(ndotl, -1.0, 1.0)) * TWO_OVER_PI;
  return wrap * TOON_U_SCALE + TOON_U_BIAS;
}

// Toon band: sample the key ramp for light 0, the cool fill ramp for lights >=1.
uniform sampler2D uCLUT;
uniform sampler2D uCLUTFill;
vec3 toonBandAtU(float u, int lightIndex) {
  if (lightIndex == 0) return texture2D(uCLUT, vec2(u, 0.5)).rgb;
  return texture2D(uCLUTFill, vec2(u, 0.5)).rgb;
}
vec3 toonBand(float ndotl, int lightIndex) {
  return toonBandAtU(clamp(toonRampU(ndotl), 0.0, 1.0), lightIndex);
}

// Order-2 spherical-harmonic ambient.
vec3 evalSH9(vec3 sh[9], vec3 n) {
  vec3 L1 = -(n.x * sh[3] + n.y * sh[1] + n.z * sh[2]);
  vec3 CROSS = n.x * n.y * sh[4] + n.y * n.z * sh[5] + n.x * n.z * sh[7];
  return SH_L0 * sh[0]
       + SH_L1 * L1
       + SH_L2_CROSS * CROSS
       + SH_L2_M0 * (3.0 * n.z * n.z - 1.0) * sh[6]
       + SH_L2_M2 * (n.x * n.x - n.y * n.y) * sh[8];
}

// Fresnel rim-glow curves A/B. base = [exp, scale, mode].
float innerGrowA(float ndotv, vec3 base) {
  float fres = 1.0 - ndotv;
  float ratio = max(fres / (base.x * ndotv + fres), 0.0);
  float bias = (base.z == 1.0) ? -0.999 : -base.z;
  float t = max(ratio * base.y + bias, 0.0);
  return clamp(t / (bias + 1.0), 0.0, 1.0);
}

float innerGrowB(float ndotv, vec3 base) {
  float fres = 1.0 - ndotv;
  float ratio = max(fres / (base.x * ndotv + fres), 0.0);
  float zb = min(base.z, 0.999);
  return min(max(ratio * base.y - zb, 0.0) / (1.0 - zb), 1.0);
}

// Reverse-fresnel alpha falloff for the jet-flame card: HIGH head-on, fades at grazing angles.
// sub/range = ReverseFresnelSub/Range; z (bias) defaults to 0. (fp fs.105a6b5e r2 block)
float flameFresnel(float ndotv, float sub, float range, float z) {
  float fres = 1.0 - ndotv;
  float ratio = max(ndotv / (sub * fres + ndotv), 0.0);
  float num = max(ratio * range - z, 0.0);
  float den = max(1.0 - z, 1e-4);
  return min(num / den, 1.0);
}

// Hard-light blend of a reflection layer over base: one branch on the blend's summed brightness
// (multiply below mid, screen above), so the base hue is kept and only its contrast is shaped.
vec3 chrHardLight(vec3 base, vec3 blend) {
  vec3 mult = 2.0 * base * blend;
  vec3 scrn = 1.0 - 2.0 * (1.0 - base) * (1.0 - blend);
  return (blend.x + blend.y + blend.z) < 1.5 ? mult : scrn;
}

// three's own shadow map feeds the SHADOW_FACTOR seam via getShadowMask().
#include <common>
#include <packing>
#include <shadowmap_pars_fragment>
uniform bool receiveShadow;
#include <shadowmask_pars_fragment>

uniform vec4 uDiffuseAlpha;      // diffuse tint x alpha
uniform vec3 uInnerGrowAColor;   // rim-glow color
uniform vec3 uInnerGrowABase;    // rim-glow curve [exp, scale, mode]
uniform vec3 uInnerGrowBColor;   // rim-glow color B
uniform vec3 uSH[9];             // SH ambient coefficients
uniform float uShScale;          // SH ambient scale
uniform vec3 uFill;              // flat fill add
uniform vec3 uLightDirs[MAX_RIG_LIGHTS];
uniform vec3 uLightColors[MAX_RIG_LIGHTS];
uniform int uNumLights;
uniform vec3 uFogColor;          // fog color
uniform float uFogAmount;        // fog amount
uniform float uGlowBlend;        // rim-glow blend
uniform float uGlowRimScale;     // editor Glow-rim slider (0 = off)
uniform float uAlphaBlend;       // 1 = smooth per-pixel alpha blend (visor/wing/glass)
uniform float uHasCover;         // 1 = mesh carries CoverSampler (cover/dissolve threshold)
uniform float uProgramDithers;   // 1 = this mesh's game program implements the Bayer dither
uniform float uDitherCoverage;   // 1 = screen doors keep all coverage above the lowest threshold
// Constant emissive pair (EmissiveColor.rgb x EmissiveIntensity). Declared in core so the
// emissive AND flat-emissive features can share it without a duplicate-declaration dance;
// unbound (and the fns using it dead) on a plain body, so it costs nothing there.
uniform vec3 uEmissive;
uniform float uEmissiveStrength;

varying vec2 vChrUv;
varying vec2 vBodyUv;   // raw UV0, the body atlas UV (vChrUv follows the diffuse's own channel)
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vViewDirW;

// Unlit emissive-only meshes (additive cores / jet vents / jet flames): start black, the
// emissive add fills them in, no albedo/lighting. See ref doc "Colour modes".
vec3 coreColorBlack() {
  return vec3(0.0);
}

// Fire + eff cards are UNLIT: pass albedo through so the white-hot core / card alpha survive
// (the lit path would saturate them). See ref doc "Colour modes".
vec3 coreColorAlbedo(vec3 albedo) {
  return albedo;
}

// Flat constant emissive add (EmissiveColor.rgb x EmissiveIntensity, no atlas). Shared by the
// flat_emissive / flat_emissive_only features; lives in core so neither duplicates the uniforms.
vec3 flatEmissiveAdd(vec3 color) {
  return color + uEmissive * uEmissiveStrength;
}

// The lit body core: SH ambient + toon-ramp direct + fresnel rim, self-shadowed. N is the
// (already normal-map-perturbed) shading normal; rimMask comes from the caller (spec_mask or 1.0).
vec3 coreLitShade(vec3 albedo, vec3 N, float rimMask) {
  vec3 V = normalize(vViewDirW);
  float ndotv = max(dot(N, V), 0.0);
  float SHADOW_FACTOR = getShadowMask();
  // The rig is fixed to the view, so the model turns under its light whether the model or the
  // camera is what's moving.
  vec3 rigN = mat3(viewMatrix) * N;
  vec3 ambient = max(evalSH9(uSH, rigN), vec3(0.0)) * albedo * uShScale * INV_PI;
  vec3 lightAccum = vec3(0.0);
  vec3 rimTint = vec3(0.0);
  // Shadow-end key band, loop-invariant so hoisted.
  vec3 keyShadowBand = toonBandAtU(RAMP_SHADOW_U, 0);
  for (int i = 0; i < MAX_RIG_LIGHTS; i++) {
    if (i >= uNumLights) break;
    float ndotl = dot(rigN, normalize(uLightDirs[i]));
    vec3 band = toonBand(ndotl, i);
    // Self-shadow slides the KEY light's ramp toward its shadow end; fills stay unshadowed.
    if (i == 0) band = mix(keyShadowBand, band, SHADOW_FACTOR);
    lightAccum += uLightColors[i] * band;
    rimTint += uLightColors[i]; // rim is tinted by scene-light COLOR, not the ndotl-gated sum
  }
  vec3 direct = albedo * lightAccum;
  float gA = innerGrowA(ndotv, uInnerGrowABase);
  vec3 rim = uGlowRimScale * gA * uInnerGrowAColor * rimMask * rimTint;
  vec3 color = ambient + (direct + rim) * DIRECT_EXPOSURE + uFill;
  // Global shadow attenuation (bottoms near half, not black); pre env-reflect / emissive.
  color *= mix(SHADOW_FLOOR, 1.0, SHADOW_FACTOR);
  return color;
}

// The 4x4 Bayer screen door's threshold at this pixel (index = pixel coord mod 4); a dithered
// fragment survives when its coverage reaches it. Under uDitherCoverage every pixel takes the
// table's lowest threshold, so a dithered surface covers every pixel where ANY alignment of the
// pattern could leave one: the silhouette no longer depends on the render resolution.
float screenDoorThreshold() {
  if (uDitherCoverage > 0.5) return BAYER16[0];
  int ix = int(mod(gl_FragCoord.x, 4.0));
  int iy = int(mod(gl_FragCoord.y, 4.0));
  return BAYER16[ix * 4 + iy];
}

// Default Bayer screen door, scoped by the baked screen_door program fact (uProgramDithers), NOT
// the CoverSampler uniform. `ditherOn` is computed in main (the dither-blend feature can force it
// true). See ref doc + transparency-and-cards.md.
void coreScreenDoor(float alpha, bool ditherOn) {
  if (ditherOn && alpha < screenDoorThreshold()) discard;
}
