// body_cel math-SSOT constants as named GLSL consts. The VALUES are a vendored snapshot of
// chrCel.math.ts (the asm-validated source of truth); semantics.test.ts asserts each literal
// here equals glslFloat(<the TS value>), so a drift in chrCel.math fails the build rather than
// silently shipping a stale number. The old token-substitution injection mechanism is gone.

// acos(x) approximation (asm 448-455).
const float ACOS_C0 = 1.5707288;
const float ACOS_C1 = -0.2121144;
const float ACOS_C2 = 0.0742611;
const float ACOS_C3 = -0.0187293;

// toon ramp U coordinate (asm 456, 468).
const float TWO_OVER_PI = 0.6366197724;
const float TOON_U_SCALE = 0.495;
const float TOON_U_BIAS = 0.5;

// order-2 SH band weights (asm 123-140) + 1/pi (asm 141-144).
const float INV_PI = 0.3183098862;
const float SH_L0 = 0.8862269254;
const float SH_L1 = 1.0233267546;
const float SH_L2_CROSS = 0.8580855131;
const float SH_L2_M0 = 0.247707963;
const float SH_L2_M2 = 0.4290427567;

// self-shadow application (chrCel.math SHADOW section).
const float RAMP_SHADOW_U = 0.005;
const float DIRECT_EXPOSURE = 1.0;
const float SHADOW_FLOOR = 0.498;

// normal-map sign conventions. TANGENT_W_SIGN = the bitangent handedness; NORMAL_MAP_FLIP =
// NORMAL_MAP_FLIP_GREEN ? -1 : 1 (a no-op multiply at 1.0, the shipped default).
const float TANGENT_W_SIGN = 1.0;
const float NORMAL_MAP_FLIP = 1.0;

// Max substituted directional lights (the fragment's light-accumulation loop bound + the
// uLightDirs/uLightColors array size). Shared with lightingRig.ts via chrCel.math MAX_RIG_LIGHTS.
const int MAX_RIG_LIGHTS = 4;

// Ordered Bayer/17 dither matrix (asm 842-846), flattened row-major [ix*4 + iy]. Shared by the
// default screen door, the fire core coverage, and the eff-card screen door.
const float BAYER16[16] = float[16](
  0.0588235296, 0.764705896, 0.235294119, 0.941176474,
  0.529411793, 0.294117659, 0.70588237, 0.470588237,
  0.176470593, 0.882352948, 0.117647059, 0.823529422,
  0.647058845, 0.411764711, 0.588235319, 0.352941185
);
