// Ungated alpha-test feature - FRAGMENT. A hard discard below a baked threshold, separate from
// (and back-to-back with) the Bayer screen door. Ref: chr-cel-shader-reference.md.
uniform float uAlphaTest;        // ungated hard-discard cutoff on the combined alpha (cb0[0].x)

// Baked per-program into extras.dsts_render.alpha_test; tests the same combined alpha the screen
// door does.
void alphaTestCoverage(float alpha) {
  if (alpha < uAlphaTest) discard;
}
