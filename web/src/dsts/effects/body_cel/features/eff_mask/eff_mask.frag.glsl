// Gallantmon (X) sword-energy (eff) cluster - FRAGMENT. Hard-discards through the independently-
// scrolled ScratchBorder mask (shape in RED). Ref: dsts-re-appendix.md (6-mesh matrix).
uniform sampler2D uEffMask;      // ScratchBorder dissolve mask (chr358eff*m); shape in RED
uniform float uEffMaskThreshold; // hard-discard cutoff on the mask RED channel
uniform float uEffMaskTime;      // shared fire clock (drives the INDEPENDENT mask scroll)
uniform vec2 uEffMaskScroll;     // mask scroll velocity (ScrollSpeedSet2U) - separate from the base
varying vec2 vEffMaskUv;         // mask UV1 (the fragment adds the independent Set2U scroll)

// The mask rides UV1, scrolls independently at Set2U, and HARD-discards where its RED < threshold.
// The fast-sliding mask over the static base carves the spark tips.
void effMaskDiscard() {
  vec2 chrEffMaskUv = vEffMaskUv + fract(uEffMaskTime * uEffMaskScroll);
  float chrEffMaskR = texture2D(uEffMask, chrEffMaskUv).r;
  if (chrEffMaskR < uEffMaskThreshold) discard;
}
