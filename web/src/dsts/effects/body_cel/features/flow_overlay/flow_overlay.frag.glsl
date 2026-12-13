// Flaming-skin body (flow-overlay) feature - FRAGMENT. One scrolling distortion field warps the
// flesh + emissive UV (the boil), then additively composites the chr_f01 flame wisps. Serves every
// flaming-skin body (meramon/birdramon/centarumon/...). Ref: fire-effects.md.
uniform sampler2D uFlowNoise;    // chr_fNNn flow-noise (OverlayDistortion slot) - warps flesh + em
uniform float uFlowNoiseStrength;// flesh + em UV warp magnitude (the boil turbulence)
uniform float uFlowTime;         // shared fire clock (viewer advances it)
uniform vec2 uFlowScrollB;       // noise scroll velocity (ScrollSpeedSet2U, the moving churn octave)
uniform float uFlowOverlayScale; // Flames toggle: 1 = boil on, 0 = clean lit skin
uniform sampler2D uFlowFlame;    // chr_f01 flame atlas (OverlayNormalSampler) - additive wisps
uniform float uFlowFlameIntensity;// wisp opacity (fp cb0 m[5].z); 0 when no flame atlas
uniform float uFlowFlameWarp;    // wisp domain-warp strength (fp cb0 m[5].w)
varying vec2 vFlowUvB;

// Warp the flesh (and, via the out offset, the emissive) UV by the scrolling distortion field.
// Noise UV = UV1 + frac(time*scroll); the Flames toggle (uFlowOverlayScale) stills it.
vec2 flowWarpUv(vec2 uv, out vec2 flowWarp) {
  flowWarp = (texture2D(uFlowNoise, vFlowUvB + fract(uFlowTime * uFlowScrollB)).xy - 0.5)
             * (uFlowNoiseStrength * uFlowOverlayScale);
  return uv + flowWarp;
}

// Additively composite the chr_f01 flame over the lit skin (alpha-gated, so it only brightens),
// riding the same scrolling UV further domain-warped by the noise. Gated by the Flames toggle.
vec4 flowWisps(vec4 tex) {
  vec2 flameScrollUv = vFlowUvB + fract(uFlowTime * uFlowScrollB);
  vec2 flameUv = flameScrollUv
               + (texture2D(uFlowNoise, vFlowUvB).xy - 0.5) * (uFlowFlameWarp * uFlowOverlayScale);
  vec4 flameCol = texture2D(uFlowFlame, flameUv);
  tex.rgb += flameCol.rgb * flameCol.a * (uFlowFlameIntensity * uFlowOverlayScale);
  return tex;
}
