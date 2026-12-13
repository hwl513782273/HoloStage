// Emissive atlas feature - VERTEX. Routes the em atlas UV on its own channel (CHR_EM_UV_ATTR, a
// #define = the em map's glTF attribute: uv / uv1 / uv2) with the em map's offset/repeat.
varying vec2 vEmUv;
uniform vec2 uEmOffset;
uniform vec2 uEmRepeat;
void emissiveVert() {
  vec2 emBase = CHR_EM_UV_ATTR;
  vEmUv = emBase * uEmRepeat + uEmOffset;
}
