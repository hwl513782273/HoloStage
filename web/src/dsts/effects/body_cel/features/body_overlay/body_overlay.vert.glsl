// Body-overlay (decal) feature - VERTEX. Layer 2 rides UV1; layer 3 (overlay_l3) rides the
// diffuse UV so it needs no varying of its own.
varying vec2 vOverlayUv;
void overlayVert() {
  vOverlayUv = uv1; // layer 2 rides UV1 (the engine's v5)
}
