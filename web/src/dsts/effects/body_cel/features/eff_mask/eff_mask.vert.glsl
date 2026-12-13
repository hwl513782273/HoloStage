// Gallantmon (X) sword-energy (eff) cluster - VERTEX. The dissolve mask rides UV1, scrolled
// independently of the base in the fragment.
varying vec2 vEffMaskUv;
void effMaskVert() {
  vEffMaskUv = uv1;
}
