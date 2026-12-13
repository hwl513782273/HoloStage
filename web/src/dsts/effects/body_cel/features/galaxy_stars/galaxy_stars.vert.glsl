// Galaxy-portal (galaxy-stars) feature - VERTEX. Emits per-vertex NDC as the screen-space star UV
// base; three perspective-interpolates it like the game's VS.
varying vec2 vStarUv;

// Per-vertex NDC as the star UV base, aspect-corrected so the tiles stay square. Reads gl_Position,
// so the composer calls it after the MVP spine.
void galaxyStarVert() {
  vec2 chrNdc = gl_Position.xy / gl_Position.w;
  float chrAspect = projectionMatrix[1][1] / projectionMatrix[0][0]; // = width / height
  vStarUv = vec2(chrNdc.x * chrAspect, chrNdc.y);
}
