varying vec2 vUv;
uniform sampler2D blurTexture1;
uniform sampler2D blurTexture2;
uniform sampler2D blurTexture3;
uniform sampler2D blurTexture4;
uniform sampler2D blurTexture5;
uniform float bloomStrength;

void main() {
  // Every pyramid level weighted EQUALLY, then one overall strength scalar.
  vec3 sum = texture2D(blurTexture1, vUv).rgb
           + texture2D(blurTexture2, vUv).rgb
           + texture2D(blurTexture3, vUv).rgb
           + texture2D(blurTexture4, vUv).rgb
           + texture2D(blurTexture5, vUv).rgb;
  gl_FragColor = vec4(bloomStrength * sum, 1.0);
}
