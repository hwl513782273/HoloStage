// Unlit additive emissive-only core (fb_03/fb_04) - FRAGMENT. Colour starts black (via the
// color_black mode key); the emissive add (emissive_add_unlit) fills it and writes the squared
// alpha; this forwards that cutout to the additive SrcAlpha gate as the output alpha.
float emissiveFinalAlphaUnlit(float alpha) {
  return alpha; // the squared emissive-card cutout - the additive SrcAlpha gate
}
