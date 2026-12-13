// body_cel FRAGMENT main() - owned by the pipeline. Declares the pipeline locals and the fixed
// skeleton (tint / albedo / lit-shade / coverage / fog / output); every per-material decision
// plugs in at a hook marker. A trailing marker is a DEFAULT kept when no feature contributes; a
// standalone marker is dropped when empty. Statement order here matches the former assembler so
// the instruction stream - hence the pixels - is unchanged.
void main() {
  // Flaming-skin boil warp offset; set by the flow-overlay feature, reused for the emissive UV.
  //@chrFlowWarpInit

  // --- diffuse fetch (warps are dead on a map-less mesh: the default `tex` keeps vec4(1.0)) ---
  //@uvInit
  //@uv_warp
  //@sample
  //@post_sample
  //@tex_composite

  // --- tint / albedo ---
  //@baseTint
  //@tint
  //@albedo

  // --- H5 colour / mode select (default = lit; color_black / color_albedo replace the default) ---
  //@nInit
  //@normal_sample
  //@shading_normal
  //@rim_mask
  //@color
  //@color_post

  // --- H6 coverage ---
  //@chrEmAlphaInit
  //@em_alpha
  //@alphaInit
  //@coverage_pre
  //@fireAlphaInit
  //@ditherOnInit
  //@dither_force
  //@coverage

  // --- H7 emissive ---
  //@em_uv
  //@em_warp
  //@em_add
  //@flat_add
  //@fog

  // --- H9 final alpha ---
  //@eff_screen_door
  //@outAlphaInit
  //@final_alpha
  //@fragColor
}
