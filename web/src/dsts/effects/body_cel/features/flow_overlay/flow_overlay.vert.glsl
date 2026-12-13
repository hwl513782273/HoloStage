// Flaming-skin body (flow-overlay) feature - VERTEX. The flow-noise + flame wisps ride UV1; the
// fragment scrolls it. UV1's multi-cycle tiling is the game's intended boil spatial frequency.
varying vec2 vFlowUvB;
void flowOverlayVert() {
  vFlowUvB = uv1;
}
