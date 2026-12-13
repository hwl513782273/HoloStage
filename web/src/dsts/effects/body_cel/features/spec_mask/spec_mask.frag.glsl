// Spec-mask feature - FRAGMENT. Masks the inner-glow rim by the a01s spec-atlas alpha (the
// game's asm-777 rim mask). Replaces the core lit path's `rimMask = 1.0` default.
uniform sampler2D uSpecMap;
float specMaskRim() {
  return texture2D(uSpecMap, vChrUv).w;
}
