// Gallantmon (X) sword-energy (eff) cluster - FRAGMENT. BINARY Bayer/17 screen-door stipple of the
// coverage (particle alpha x emissive alpha, passed in as emA), not a smooth blend. Survivors
// output FULL weight (bloom fills the grain into a glow). The threshold is the core's shared one.
float effScreenDoor(float alpha, float emA) {
  if (alpha * emA < screenDoorThreshold()) discard;
  return 1.0;
}
