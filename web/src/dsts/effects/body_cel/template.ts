// The body_cel template: the chr-cel body shader as a core spine + the feature registry.
// `assemble(BODY_CEL_TEMPLATE, bodyCelActive(...))` yields the per-material vertex/fragment source.
// Emission order is the `//@phase` marker order in the core skeletons; within a phase, ops run in
// node list order (core spine first, then BODY_CEL_FEATURES order).

import type { ShaderTemplate } from './assemble';

import constants from './core/constants.glsl?raw';
import fragHead from './core/frag.head.glsl?raw';
import vertHead from './core/vert.head.glsl?raw';
import { CORE_NODES, FRAG_SKELETON, VERT_SKELETON } from './core/nodes';
import { BODY_CEL_FEATURES } from './pipeline';

/** The orderings that are load-bearing on the real roster: two co-occurring features that update
 *  the same local at the same phase. Each `[earlier, later]` must hold in BODY_CEL_FEATURES order;
 *  pipeline.test.ts asserts it so a registry re-sort fails loudly instead of moving pixels. Every
 *  other same-local pair is role-exclusive on the roster. */
export const ORDER_CONSTRAINTS: readonly (readonly [string, string])[] = [
  ['body_overlay', 'overlay_l3'], // overlay layer 2 before layer 3
  ['normal_map', 'eye_overlay_body_normal'], // declare mapN before the blend reassigns it
  ['flame', 'alpha_test'], // flame coverage before the alpha test
  ['uv_distort', 'unlit_emissive'], // fire final-alpha before the unlit forward
];

export const BODY_CEL_TEMPLATE: ShaderTemplate = {
  prelude: { vertex: vertHead, fragment: `${constants}\n${fragHead}` },
  skeleton: { vertex: VERT_SKELETON, fragment: FRAG_SKELETON },
  nodes: [...CORE_NODES, ...BODY_CEL_FEATURES],
};
