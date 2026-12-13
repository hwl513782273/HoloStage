// The unified resolver: read a material's baked declaration ONCE and map it into
// the viewer's behavior stages. This is the single dispatch point the doc calls
// for - it replaces the three separate per-table lookups.

import type * as THREE from 'three';
import { getDstsExtras, getDstsRenderState, type DstsBlend } from '@shaders/shaderRegistry';
import type { RenderState, ResolvedRecipe } from './types';

const EMPTY: ResolvedRecipe = { state: {} };

function isAdditiveBlend(blend: DstsBlend | undefined): boolean {
  return blend?.src === 'src_alpha' && blend.dst === 'one' && blend.op === 'add';
}

/** Read a material's baked `extras.dsts_render` and map it into the `state` stage:
 *  the post-apply render-state (merged) `applyRenderState` writes. Returns the empty
 *  recipe for non-pipeline materials (no `extras.dsts`) and for plain bodies that
 *  carry no baked render-state - most of the roster.
 *
 *  Load-time feature INPUTS (the flame/overlay/wing/mask atlas pulls) are no longer a
 *  stage here: each body_cel feature declares its own `resolve` descriptor and the
 *  `resolveFeatureTextures` harness (body_cel/resolveFeatures.ts) runs them, keyed on
 *  the same baked facts. */
export function resolveRecipe(mat: THREE.Material): ResolvedRecipe {
  const extras = getDstsExtras(mat);
  if (!extras) return EMPTY;

  let state: RenderState | null = null;

  // Recovered render-state (blend / cull) is baked per-material by the exporter
  // into `extras.dsts_render` - the canonical source for these fields. Feed it into
  // the compose/state stages so the downstream appliers (ChrCel's alphaBlend,
  // applyRenderState's side) stay unchanged. Absent on models exported before the
  // bake - those simply resolve to the empty recipe.
  const render = getDstsRenderState(mat);
  // NOTE: alpha_mode BLEND is NOT mapped here - ChrCelEffect reads the baked alpha_mode off the
  // material directly (its autoBlend/alphaBlend logic), so there is no viewer-side compose stage.
  const twoSided = render?.cull === 'none';
  if (twoSided) (state ??= {}).doubleSided = true;
  // A double-sided BLEND surface must not write depth or it self-occludes: near
  // faces / fray edges stamp depth over the far half of the same translucent
  // membrane (fire-tail cloth, insect wings, halo crests). Single-sided BLEND
  // bodies keep depth-write (ChrCel's near-opaque cel path), so gate on both.
  if (render?.alpha_mode === 'BLEND' && twoSided) (state ??= {}).noDepthWrite = true;
  // An EXPLICIT baked `depth_write: false` is the per-draw state RenderDoc read off the
  // mesh's real colour pass, and it outranks the double-sided inference above. The
  // engine reaches the same place a different way - a depth PREPASS writes depth, then
  // the colour pass tests Equal with writes off - which the viewer does not replicate,
  // so honouring the colour pass verbatim is both the faithful and the correct read.
  // Without it a stack of blended cards occludes itself through its own transparent
  // regions and pops as the transparent sort order flips (chr805's 39 smoke cards).
  // Gated on transparency for the same reason noDepthWrite is: a PBR restore leaves
  // the mesh opaque and must keep depth-write.
  if (render?.depth_write === false) (state ??= {}).noDepthWrite = true;
  // A baked additive `blend` (src_alpha, one, add) marks an additively-drawn mesh (recovered per-draw OM
  // blend state) - route it to the `state` stage so applyRenderState flips the
  // material to AdditiveBlending on top of whatever shade selectShader picked. This
  // is the canonical, provenanced replacement for any name-based (`fb_*`) additive
  // guess - the same `fb_*` prefix carries opaque, alpha-blend, and additive meshes.
  // Other blend equations have no viewer path yet and draw with normal blending.
  if (isAdditiveBlend(render?.blend)) (state ??= {}).additive = true;
  // NOTE: the load-time feature GRANTS that used to live here (flowOverlay off
  // `overlay_mode`, bodyOverlay/wingScroll/effMask off their `shader_behavior`
  // modules) now live with their features: each feature's `resolve` descriptor
  // gates on the same baked fact (body_cel/features/*/resolve.ts), run by
  // resolveFeatureTextures. Only the `state` stage is mapped here.
  // Post-apply render-state, from the baked fields (applied generically
  // by applyRenderState): a draw-order override for stacked energy layers, an
  // UNCONDITIONAL depth-write-off for stacked OPAQUE layers, and keeping a translucent
  // surface out of the chr depth prepass. The manager runs applyRenderState for both
  // the monolith and composer paths, so these are baked-driven for both.
  if (render?.render_order != null) (state ??= {}).renderOrder = render.render_order;
  // `force_no_depth_write: true` means "force material.depthWrite off UNCONDITIONALLY"
  // (unlike the transparency-gated noDepthWrite above) - the baked spelling of the v2
  // catalog `state.depthWrite:false`. It exists for stacked OPAQUE energy layers that must
  // depth-TEST against the body but not occlude EACH OTHER: gallantmon-x's opaque center_blue
  // shell wraps the center_white core, so if the shell writes depth it hides the core drawn
  // after it (renderOrder 20 < 30). center_white also reaches depthWrite-off via the BLEND +
  // two-sided noDepthWrite path, which is why only the opaque shell regressed.
  if (render?.force_no_depth_write === true) (state ??= {}).depthWrite = false;
  if (render?.no_depth_prepass) (state ??= {}).noDepthPrepass = true;

  if (!state) return EMPTY;
  return { state };
}
