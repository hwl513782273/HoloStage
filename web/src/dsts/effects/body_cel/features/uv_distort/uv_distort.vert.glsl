// Fire flame-boil (uv-distort) feature - VERTEX. The flow-noise layer rides UV1; the fragment
// scrolls + samples it to warp the flame diffuse UV.
varying vec2 vFireNoiseUv;
void fireVert() {
  vFireNoiseUv = uv1; // flow-noise layer rides UV1 (fragment scrolls + samples it)
}
