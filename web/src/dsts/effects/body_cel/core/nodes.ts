// The body_cel core spine as template nodes. Each fixed statement of main() (uv/tex/base/albedo/
// N/colour/coverage/fog/output; vertex objnormal/skin-MVP/worldpos/shadow) is a core node at its
// own phase. The DEFAULT nodes (sample, rim_mask, color, coverage, plus the vertex `uv` varying)
// are fallbacks that drop when a feature fills their phase. `*.skeleton.glsl` holds the comment/
// blank scaffold + a `//@phase` marker per slot, in emission order.

import type { Op, ShaderNode } from '../assemble';

import fragSkeleton from './frag.skeleton.glsl?raw';
import vertSkeleton from './vert.skeleton.glsl?raw';

export const FRAG_SKELETON = fragSkeleton;
export const VERT_SKELETON = vertSkeleton;

/** A core fragment statement node (always present): one op at its own phase. */
function coreStmt(phase: string, code: string): ShaderNode {
  return { key: `core:${phase}`, isCore: true, fragment: { ops: [{ phase, code }] } };
}

/** A core fragment DEFAULT node: its op drops when any other node injects at the phase. */
function coreDefault(phase: string, code: string): ShaderNode {
  return {
    key: `core:default:${phase}`,
    isCore: true,
    isDefault: true,
    fragment: { ops: [{ phase, code }] },
  };
}

// --- fragment core nodes, in skeleton order -----------------------------------------------------
const FRAG_CORE: ShaderNode[] = [
  coreStmt('chrFlowWarpInit', 'vec2 chrFlowWarp = vec2(0.0);'),
  coreStmt('uvInit', 'vec2 uv = vChrUv;'),
  coreDefault('sample', 'vec4 tex = vec4(1.0);'),
  coreStmt('baseTint', 'vec4 base = uDiffuseAlpha * tex;'),
  coreStmt('albedo', 'vec3 albedo = base.rgb;'),
  coreStmt('nInit', 'vec3 N = normalize(vWorldNormal);'),
  coreDefault('rim_mask', 'float rimMask = 1.0;'),
  coreDefault('color', 'vec3 color = coreLitShade(albedo, N, rimMask);'),
  coreStmt('chrEmAlphaInit', 'float chrEmAlpha = 1.0;'),
  coreStmt('alphaInit', 'float alpha = base.a;'),
  coreStmt('fireAlphaInit', 'float fireAlpha = 0.0;'),
  coreStmt('ditherOnInit', 'bool ditherOn = uAlphaBlend < 0.5 && uProgramDithers > 0.5;'),
  coreDefault('coverage', 'coreScreenDoor(alpha, ditherOn);'),
  coreStmt('fog', 'color = mix(color, uFogColor, clamp(uFogAmount, 0.0, 1.0));'),
  coreStmt('outAlphaInit', 'float outAlpha = mix(1.0, alpha, uAlphaBlend);'),
  coreStmt('fragColor', 'gl_FragColor = vec4(max(color, vec3(0.0)), outAlpha);'),
];

// --- vertex core nodes, in skeleton order -------------------------------------------------------
const VERT_SKIN = `#include <skinbase_vertex>
#include <skinnormal_vertex>
vec3 transformed = position;
#include <skinning_vertex>`;

// Default placement: declares worldPos/mvPosition and writes gl_Position + vWorldNormal from the
// skinned vertex. A feature that places the vertex itself (billboard) fills this phase instead.
const VERT_PLACE = `vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
gl_Position = projectionMatrix * mvPosition;
vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`;

// View direction, then the locals three's <shadowmap_vertex> chunk reads (transformedNormal,
// worldPosition) for shadow-receive coords, taken from the placed world position.
const VERT_SHADOW = `vViewDirW = cameraPosition - worldPos.xyz;
vec3 transformedNormal = normalMatrix * objectNormal;
vec4 worldPosition = worldPos;
#include <shadowmap_vertex>`;

const vertNode = (key: string, isDefault: boolean, op: Op): ShaderNode => ({
  key,
  isCore: true,
  isDefault: isDefault || undefined,
  vertex: { ops: [op] },
});

const VERT_CORE: ShaderNode[] = [
  vertNode('core:bodyUv', false, { phase: 'pre_spine', code: 'vBodyUv = uv;' }),
  // The `uv` varying default (`vChrUv = uv;`) drops when the map feature routes the diffuse UV.
  vertNode('core:default:uv', true, { phase: 'uv', code: 'vChrUv = uv;' }),
  vertNode('core:objectNormal', false, {
    phase: 'objectNormal',
    code: 'vec3 objectNormal = normalize(normal);',
  }),
  vertNode('core:skin', false, { phase: 'skin', code: VERT_SKIN }),
  vertNode('core:default:place', true, { phase: 'place', code: VERT_PLACE }),
  vertNode('core:vWorldPos', false, { phase: 'vWorldPos', code: 'vWorldPos = worldPos.xyz;' }),
  vertNode('core:shadow', false, { phase: 'shadow', code: VERT_SHADOW }),
];

/** All core spine nodes (fragment + vertex), listed first in the template so feature nodes keep
 *  their registry order (the within-phase tie-break) and helper-GLSL emission order. */
export const CORE_NODES: readonly ShaderNode[] = [...FRAG_CORE, ...VERT_CORE];
