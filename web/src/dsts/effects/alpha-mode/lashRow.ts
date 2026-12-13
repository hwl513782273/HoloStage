// Lash dispatch: MASK alpha-mode + per-row visibility.
//
// DSTS lash meshes carry one of 14 distinct shader_hash values (one per
// expression-side role: opend_l/r, closed_l/r, smile_l/r, angry_l/r,
// half_l/r, surprised_l/r, plus lilithmon-only close_l/r typo variants).
// The full 575-chr corpus was surveyed and the 14 hashes have zero false
// positives (no non-lash mesh uses them) and zero false negatives (no
// `eye_lash_*` mesh uses any other hash), so dispatch by hash alone is
// safe - see the lash-visibility note kept on the historical
// LashVisibilityEffect for the audit details.
//
// At rest the game engine hides inactive expression lashes by giving
// their bones bind_pose.scale=0.1, but Blender's EditBone discards that
// scale and the exporter ships every lash mesh full-size so the viewer
// can swap them per expression.
//
// One instance per (cutoff, row) tuple - `row: 'special'` never matches
// a numeric activeRow so it stays hidden until the engine swaps it in
// via per-anim tags (not modeled in the viewer).

import type * as THREE from 'three';
import { EffectName, type EffectDeps, type MaterialEffect } from '@shaders/materialEffect';
import { setDeclaredState } from '@shaders/renderstate/renderState';

/** Expression-row tag. Numbers map to the 4-row b01m atlas convention
 *  (0=open, 1=closed, 2=smile, 3=angry). `'special'` is the J_special*-
 *  bound half / surprised frames that aren't represented in the 4-row UI
 *  and hide on every row by virtue of never equalling a numeric row. */
export type LashExpressionRow = 0 | 1 | 2 | 3 | 'special';

export interface LashRowOptions {
  /** MASK alphaTest cutoff. Default 0.5 (matches every lash _fp.shad). */
  cutoff?: number;
  /** The row this lash pair belongs to. */
  row: LashExpressionRow;
}

export class LashRowEffect implements MaterialEffect {
  readonly effectName = EffectName.LashRow;
  private readonly cutoff: number;
  private readonly row: LashExpressionRow;

  constructor(opts: LashRowOptions) {
    this.cutoff = opts.cutoff ?? 0.5;
    this.row = opts.row;
  }

  apply(mat: THREE.Material, _mesh: THREE.Mesh, deps: EffectDeps): THREE.Material {
    // Per-row visibility is visibility, not render-state, so it stays in apply.
    mat.visible = this.row === deps.eyeExpressionRow;
    // MASK render-state (transparent off, alphaTest cut) DECLARED for applyRenderState.
    setDeclaredState(mat, { transparent: false, alphaTest: this.cutoff });
    return mat;
  }
}
