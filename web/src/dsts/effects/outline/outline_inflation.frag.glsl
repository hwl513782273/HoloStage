// Inverted-hull outline shell fragment: a flat, unlit tint. The hull's only job is to paint a
// solid colour at the silhouette, so it takes no lighting (the former MeshStandardMaterial clone
// was lit - invisible at the default black tint, but it could leak specular/emissive; a flat
// output is both cleaner and the standard Xrd/Persona outline). OutputPass tonemaps + encodes it,
// same as every other pass. `uOutlineColor` is the editor tint in linear working space.
uniform vec3 uOutlineColor;
void main() {
  gl_FragColor = vec4(uOutlineColor, 1.0);
}
