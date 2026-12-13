// Eye-overlay body feature - FRAGMENT. The game blends the overlay over the body atlas per pixel
// (lerp(a01@UV0, overlay, coverage)). The viewer bakes that composite in overlay-UV space, which is
// exact wherever an overlay triangle was drawn (alpha 1) but cannot hold triangles whose overlay UV
// collapses to a single texel - those read b01's own alpha there, so the body atlas shows through.
uniform sampler2D uEyeBodyMap;

vec4 eyeOverlayOverBody(vec4 tex) {
  vec3 body = texture2D(uEyeBodyMap, vBodyUv).rgb;
  return vec4(mix(body, tex.rgb, tex.a), 1.0);
}
