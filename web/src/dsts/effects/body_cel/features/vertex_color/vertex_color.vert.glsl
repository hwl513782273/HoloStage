// Per-vertex COLOR_0 modulation - VERTEX. Passes the flame vertex colour through (fb_02). three
// declares `attribute vec4 color` under USE_COLOR_ALPHA (emitted alongside this feature).
varying vec4 vChrColor;
void vertexColorVert() {
  vChrColor = color; // per-vertex COLOR_0 (fb_02 flame modulation)
}
