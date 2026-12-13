import { withOps, type BodyCelFeature } from '@shaders/effects/body_cel/pipeline.defines';
import vert from './vertex_color.vert.glsl?raw';
import frag from './vertex_color.frag.glsl?raw';

// The shared GLSL is re-exported so the gamma variant (a separate feature, mutually exclusive
// with this one) emits the identical vert/frag body and differs only in its tint injection.
export const VERTEX_COLOR_VERT = vert;
export const VERTEX_COLOR_FRAG = frag;

// Raw per-vertex COLOR multiply (fb_02). The gamma-degamma meshes take vertex_color_gamma.
export const vertexColor: BodyCelFeature = {
  key: 'vertex_color',
  active: (d) => d.hasVertexColor && !d.hasVertexColorGamma,
  // USE_COLOR_ALPHA -> three declares `attribute vec4 color;`.
  defines: () => ({ CHR_HAS_VERTEX_COLOR: '', USE_COLOR_ALPHA: '' }),
  vertex: withOps([{ phase: 'pre_normal', code: 'vertexColorVert();' }], vert),
  fragment: withOps([{ phase: 'tint', code: 'base = vertexColorTint(base);' }], frag),
};
