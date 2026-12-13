// The body_cel feature registry: the chr-cel body ubershader's per-material features. template.ts
// places these after the core spine nodes in BODY_CEL_TEMPLATE, and
// `assemble(BODY_CEL_TEMPLATE, bodyCelActive(BODY_CEL_FEATURES, d))` yields the per-material
// vertex/fragment source. Registry ORDER is the within-phase tie-break + feature helper-GLSL
// emission order; it respects the only orderings that matter on real meshes (overlay layer 2
// before 3, flame coverage before alpha test, fire final-alpha
// before unlit - asserted as ORDER_CONSTRAINTS in template.ts).

import type { BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';

import { skinning } from './features/skinning';
import { map } from './features/map';
import { normalMap } from './features/normal_map';
import { eyeOverlayBody, eyeOverlayBodyNormal } from './features/eye_overlay_body';
import { specMask } from './features/spec_mask';
import { bodyOverlay } from './features/body_overlay';
import { overlayL3 } from './features/overlay_l3';
import { wingScroll } from './features/wing_scroll';
import { envReflect } from './features/env_reflect';
import { emissive } from './features/emissive';
import { emissiveFlowWarp } from './features/emissive_flow_warp';
import { emissiveAddBase } from './features/emissive_add_base';
import { emissiveAddUnlit } from './features/emissive_add_unlit';
import { flowOverlay } from './features/flow_overlay';
import { uvDistort } from './features/uv_distort';
import { flame } from './features/flame';
import { galaxyStars } from './features/galaxy_stars';
import { effScroll } from './features/eff_scroll';
import { effMask } from './features/eff_mask';
import { effScreenDoor } from './features/eff_screen_door';
import { vertexColor } from './features/vertex_color';
import { vertexColorGamma } from './features/vertex_color_gamma';
import { unlitEmissive } from './features/unlit_emissive';
import { flatEmissive } from './features/flat_emissive';
import { flatEmissiveOnly } from './features/flat_emissive_only';
import { ditherBlend } from './features/dither_blend';
import { unlit } from './features/unlit';
import { billboard } from './features/billboard';
import { alphaTest } from './features/alpha_test';
import { colorBlack } from './features/color_black';
import { colorAlbedo } from './features/color_albedo';

/** The body_cel feature registry, in compiler emit/within-phase order. */
export const BODY_CEL_FEATURES: readonly BodyCelFeature[] = [
  skinning,
  map,
  normalMap,
  eyeOverlayBody,
  eyeOverlayBodyNormal,
  specMask,
  bodyOverlay,
  overlayL3,
  wingScroll,
  envReflect,
  emissive,
  emissiveFlowWarp,
  emissiveAddBase,
  emissiveAddUnlit,
  flowOverlay,
  uvDistort,
  flame,
  galaxyStars,
  effScroll,
  effMask,
  effScreenDoor,
  vertexColor,
  vertexColorGamma,
  unlitEmissive,
  flatEmissive,
  flatEmissiveOnly,
  ditherBlend,
  unlit,
  billboard,
  alphaTest,
  colorBlack,
  colorAlbedo,
];
