// Soft-edged stage disc: full uOpacity in the middle, fading out toward the rim.
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;

void main() {
  float d = length(vUv - vec2(0.5)) * 2.0;
  float alpha = (1.0 - smoothstep(0.4, 1.0, d)) * uOpacity;
  gl_FragColor = vec4(uColor, alpha);
}
