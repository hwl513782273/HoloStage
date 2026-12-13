// The body_cel shader assembler: splices the active nodes' GLSL into the core skeletons.
//
// A template is a per-stage main() skeleton (`//@<phase>` marker lines in emission order), an
// always-on prelude, and an ordered list of NODES (core spine steps + features). Each node may
// carry helper GLSL (emitted before main) and ops (statements spliced in at a phase marker).
// Assembly, per stage:
//   (1) active set   - core nodes are always in; feature nodes only when their key is active.
//   (2) default-drop - a core `isDefault` op at a phase drops when any other active node also
//       has an op there (e.g. the `vec4 tex = vec4(1.0);` fallback yields to the map sample).
//   (3) order        - ops at the same phase run in node list order. That list order is the only
//       hand-ordering left; ORDER_CONSTRAINTS (template.ts) pins the pairs that matter.
//   (4) emit         - prelude, then each active feature's helper GLSL in list order, then the
//       skeleton with each marker replaced by its ops (indented to the marker). A marker with
//       no ops is dropped.

/** One statement spliced into main() at a `//@<phase>` marker. */
export interface Op {
  readonly phase: string;
  readonly code: string;
}

/** A node's contribution to one stage: helper/uniform GLSL emitted before main(), plus its ops. */
export interface NodeStage {
  readonly code?: string;
  readonly ops?: readonly Op[];
}

/** One feature or one core spine step. `isCore` nodes are always active; `isDefault` marks a
 *  core fallback op that yields its phase to any other node's op there. */
export interface ShaderNode {
  readonly key: string;
  readonly isCore?: boolean;
  readonly isDefault?: boolean;
  readonly vertex?: NodeStage;
  readonly fragment?: NodeStage;
}

export type Stage = 'vertex' | 'fragment';

export interface ShaderTemplate {
  readonly prelude: { readonly vertex: string; readonly fragment: string };
  readonly skeleton: { readonly vertex: string; readonly fragment: string };
  /** Core nodes first, then features. List order is the within-phase tie-break. */
  readonly nodes: readonly ShaderNode[];
}

/** The assembled GLSL for both stages, ready for a THREE.ShaderMaterial. */
export interface AssembledShader {
  vertexShader: string;
  fragmentShader: string;
}

const MARKER = /^(\s*)\/\/@(\w+)\s*$/;

/** The phase names a skeleton declares, in emission order. */
export function skeletonPhases(skeleton: string): string[] {
  return skeleton
    .split('\n')
    .map((line) => MARKER.exec(line)?.[2])
    .filter((p): p is string => p != null);
}

/** Group a stage's active ops by phase (list order within a phase), applying the default-drop. */
function opsByPhase(
  template: ShaderTemplate,
  stage: Stage,
  activeKeys: ReadonlySet<string>,
): Map<string, Op[]> {
  const placed = new Map<string, { op: Op; isDefault: boolean }[]>();
  for (const node of template.nodes) {
    if (!node.isCore && !activeKeys.has(node.key)) continue;
    for (const op of node[stage]?.ops ?? []) {
      const entry = { op, isDefault: node.isDefault === true };
      const list = placed.get(op.phase);
      if (list) list.push(entry);
      else placed.set(op.phase, [entry]);
    }
  }

  const chosen = new Map<string, Op[]>();
  for (const [phase, entries] of placed) {
    const overrides = entries.filter((e) => !e.isDefault);
    chosen.set(
      phase,
      (overrides.length ? overrides : entries).map((e) => e.op),
    );
  }
  return chosen;
}

function fillSkeleton(skeleton: string, chosen: Map<string, Op[]>): string {
  const out: string[] = [];
  for (const line of skeleton.split('\n')) {
    const m = MARKER.exec(line);
    if (!m) {
      out.push(line);
      continue;
    }
    const [, indent, phase] = m;
    for (const op of chosen.get(phase) ?? []) {
      for (const codeLine of op.code.split('\n')) out.push(indent + codeLine);
    }
  }
  return out.join('\n');
}

function assembleStage(
  template: ShaderTemplate,
  stage: Stage,
  activeKeys: ReadonlySet<string>,
): string {
  const blocks: string[] = [template.prelude[stage].trim()];
  for (const node of template.nodes) {
    if (node.isCore || !activeKeys.has(node.key)) continue;
    const code = node[stage]?.code;
    if (code) blocks.push(code.trim());
  }
  blocks.push(
    fillSkeleton(template.skeleton[stage].trim(), opsByPhase(template, stage, activeKeys)),
  );
  return `${blocks.join('\n\n')}\n`;
}

/** Assemble the vertex + fragment source for the given active feature keys. */
export function assemble(
  template: ShaderTemplate,
  activeKeys: ReadonlySet<string>,
): AssembledShader {
  return {
    vertexShader: assembleStage(template, 'vertex', activeKeys),
    fragmentShader: assembleStage(template, 'fragment', activeKeys),
  };
}
