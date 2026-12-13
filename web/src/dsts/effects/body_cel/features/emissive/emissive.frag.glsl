// Emissive feature - FRAGMENT. Post-lighting / pre-fog atlas emissive add on the em UV.
// uEmissive/uEmissiveStrength are declared in core (shared with the flat-emissive features). The
// unlit-core add (emissiveAddUnlit) outputs the core at full brightness and squares its alpha for
// the SrcAlpha gate; the emissive_add_base / emissive_add_unlit keys select which runs. The unused
// add folds away. Ref: chr-cel-shader-reference.md.
uniform sampler2D uEmissiveMap;
varying vec2 vEmUv;

// Ride the flow-overlay boil warp so the glow churns with the flesh.
vec2 emissiveFlowWarp(vec2 emUv, vec2 flowWarp) {
  return emUv + flowWarp;
}

vec3 emissiveAddBase(vec3 color, vec2 emUv) {
  return color + texture2D(uEmissiveMap, emUv).rgb * uEmissive * uEmissiveStrength;
}

// Additive core (fb_03/fb_04): output the core at FULL brightness (cb0[1]=[1,1,1,1], NOT the fire
// shader's EmissiveIntensity). Out-alpha = core.a^2 (the SrcAlpha additive gate).
vec3 emissiveAddUnlit(vec3 color, vec2 emUv, out float alpha) {
  vec4 emCard = texture2D(uEmissiveMap, emUv);
  alpha = emCard.a * emCard.a;
  return color + emCard.rgb;
}
