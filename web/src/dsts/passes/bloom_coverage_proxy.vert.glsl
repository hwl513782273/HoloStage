#include <common>
#include <skinning_pars_vertex>
varying vec2 vUv;
void main() {
  vUv = uv;
  #include <skinbase_vertex>
  vec3 transformed = position;
  #include <skinning_vertex>
  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
}
