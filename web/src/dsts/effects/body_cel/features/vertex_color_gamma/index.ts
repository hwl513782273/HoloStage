import {
  withOps,
  type BodyCelFeature,
  type FeatureContext,
} from '@shaders/effects/body_cel/pipeline.defines';
import {
  VERTEX_COLOR_VERT,
  VERTEX_COLOR_FRAG,
} from '@shaders/effects/body_cel/features/vertex_color';

// Degamma'd per-vertex COLOR multiply (chr805: pow(vcol.rgb, g) before the multiply). Shares the
// vertex_color GLSL; mutually exclusive with the raw variant, so only one emits.
export const vertexColorGamma: BodyCelFeature = {
  key: 'vertex_color_gamma',
  active: (d) => d.hasVertexColor && d.hasVertexColorGamma,
  // Separate define so the raw-multiply meshes keep byte-identical math (distinct program).
  defines: () => ({
    CHR_HAS_VERTEX_COLOR: '',
    USE_COLOR_ALPHA: '',
    CHR_HAS_VERTEX_COLOR_GAMMA: '',
  }),
  uniforms: (ctx: FeatureContext) => ({
    uVertexColorGamma: { value: ctx.ov?.vertex_color_gamma ?? 1 },
  }),
  vertex: withOps([{ phase: 'pre_normal', code: 'vertexColorVert();' }], VERTEX_COLOR_VERT),
  fragment: withOps(
    [
      {
        phase: 'tint',
        code: 'base = vertexColorTintGamma(base);',
      },
    ],
    VERTEX_COLOR_FRAG,
  ),
};
