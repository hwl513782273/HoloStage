// flow_overlay load-time input: load the per-material data the chr-cel flaming-skin body path
// needs (Meramon, Birdramon, ...). It binds two textures ORPHANED from the standard glTF channels
// (chr_fNNn flow-noise + chr_f01 flame atlas), reads the warp/flame/scroll uniforms, and stashes a
// FlowOverlay payload on material.userData for ChrCelEffect. NOT the eff-fire path. See
// notes/fire-effects.md.
//
// The gate/activation asymmetry is DELIBERATE and now co-located: the load-time gate keys on the
// baked `overlay_mode` (present on every flame body, value ignored - one CHR_HAS_FLOW_OVERLAY branch
// serves all), while the SHADER feature activates on the `flow_overlay` module. It does not misfire:
// the pull self-gates on the OverlayDistortionStrength noise slot, so a material with overlay_mode
// but no flame noise (the flame chrs' shared-hash eye/face parts) resolves nothing.

import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getDstsRenderState, getDstsTextureIndex, getDstsUniform } from '@shaders/shaderRegistry';
import type { FeatureResolve } from '@shaders/effects/body_cel/pipeline.defines';
import { vec2Uniform } from '@shaders/effects/body_cel/resolveFeatures';

/** Per-material scrolling flow-overlay, stashed on
 *  `material.userData.dstsFlowOverlay` for the chr-cel flaming-skin body path.
 *  `noiseTex` is the `chr_fNNn` flow-noise (the distortion field); `scrollB` is the
 *  moving `ScrollSpeedSet2U` scroll velocity that churns it; `flameTex` is the
 *  `chr_f01` flame-color atlas that composites over the body as the wisps. */
export interface FlowOverlay {
  /** The `chr_fNNn` flow-noise (distortion field). Always present - a flow body is
   *  only resolved when it binds this (see the pull's self-gate). */
  readonly noiseTex: THREE.Texture;
  /** The `chr_f01` flame-color atlas (OverlayNormalSampler slot). The composite body
   *  fp additively composites this over the lit skin - `albedo += flame.rgb * flame.a`
   *  - sampled at the scrolling, noise-warped UV, giving the yellow wisps that lick up
   *  off the body (RE: meramon fp eid 573, t5). `null` if the body binds no flame atlas
   *  (the wisp layer is then skipped). */
  readonly flameTex: THREE.Texture | null;
  /** The moving `ScrollSpeedSet2U` scroll velocity (the noise churn octave). */
  readonly scrollB: readonly [number, number];
  /** The flesh/em boil warp magnitude - the per-material `FogParams` uniform (a
   *  misleadingly-named slot the fire shaders repurpose as the warp strength: RE-
   *  confirmed FogParams === fragment cb0 warp-strength register across meramon 0.05,
   *  birdramon 0.10, burninggreymon 0.10, megidramon 0.10, byte-exact even where the
   *  register moves between FP variants). Already in the canonical GLB - no bake needed. */
  readonly warpStrength: number;
  /** The additive flame-wisp opacity - the per-material `CLUTSampler` uniform (another
   *  repurposed slot: RE-confirmed CLUTSampler === the fragment cb0 flame-alpha
   *  multiplier, value-matched on megidramon 0.40; meramon 1.0). Also already in the
   *  GLB - no bake. (`flame_warp` stayed 1.0 on every body measured, so it is a plain
   *  constant in ChrCel, not sourced here.) */
  readonly flameIntensity: number;
}

/** Read the flow-overlay payload the resolve harness stashed, or null. */
export function getFlowOverlay(mat: THREE.Material): FlowOverlay | null {
  return (mat.userData?.dstsFlowOverlay as FlowOverlay | undefined) ?? null;
}

export const flowOverlayResolve: FeatureResolve = {
  // Granted by the baked overlay_mode (its value ignored). Preserves the retired
  // wantsFeature(mat, 'flowOverlay') grant.
  gate: (mat) => getDstsRenderState(mat)?.overlay_mode != null,
  needsUv1: true,
  stashKey: 'dstsFlowOverlay',
  pull: async (mat, gltf: GLTF): Promise<FlowOverlay | null> => {
    // A real flaming-skin body binds the flow-noise (chr_fNNn) on
    // `OverlayDistortionStrength` - the boil IS that noise-driven UV warp. The
    // eye/face parts of the flame chrs (meramon/bluemeramon/burninggreymon/
    // megidramon) SHARE the fire shader hash, so the exporter bakes `overlay_mode`
    // on them too, but they bind NO noise - their `OverlayNormalSampler` is the p01
    // iris, not a flame. Without this gate they'd be granted the flow feature and
    // warp the eye's diffuse UV by the iris texture, shifting the composed eyes when
    // Flames turn on. No noise -> not a flaming-skin body; skip.
    const noiseIdx = getDstsTextureIndex(mat, 'OverlayDistortionStrength');
    if (noiseIdx === null) return null;

    // Flow-noise (chr_fNNn) - the distortion field that warps the flesh + emissive
    // sampling UV (the boil). NoColorSpace: it's a normal/flow map. The atlas
    // scrolls, so it must wrap.
    const noiseTex = (await gltf.parser.getDependency('texture', noiseIdx)) as THREE.Texture;
    if (!noiseTex) return null;
    noiseTex.colorSpace = THREE.NoColorSpace;
    noiseTex.wrapS = THREE.RepeatWrapping;
    noiseTex.wrapT = THREE.RepeatWrapping;
    noiseTex.needsUpdate = true;

    // Flame-color atlas (chr_f01, OverlayNormalSampler slot) - the additive wisp
    // layer the composite body fp composites over the lit skin. sRGB (it is a color
    // atlas, unlike the noise); scrolls, so it must wrap. Optional: a body binding no
    // flame atlas just renders the boil without wisps.
    let flameTex: THREE.Texture | null = null;
    const flameIdx = getDstsTextureIndex(mat, 'OverlayNormalSampler');
    if (flameIdx !== null) {
      const t = (await gltf.parser.getDependency('texture', flameIdx)) as THREE.Texture;
      if (t) {
        t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.needsUpdate = true;
        flameTex = t;
      }
    }

    // The moving scroll set (ScrollSpeedSet2U) is the noise churn octave.
    const scrollB = vec2Uniform(mat, 'ScrollSpeedSet2U', [0, 0]);

    // Warp strength = the FogParams uniform (the fire shaders repurpose that slot as
    // the flesh/em warp magnitude; RE-confirmed === fragment cb0 warp register).
    // Fall back to a mild default if a body somehow lacks it.
    const warpStrength = getDstsUniform(mat, 'FogParams')?.[0] ?? 0.05;

    // Flame-wisp opacity = the CLUTSampler uniform (likewise repurposed; RE-confirmed
    // === the flame-alpha multiplier register, megidramon 0.40 / meramon 1.0). Full
    // opacity if a body lacks it.
    const flameIntensity = getDstsUniform(mat, 'CLUTSampler')?.[0] ?? 1.0;

    return { noiseTex, flameTex, scrollB, warpStrength, flameIntensity } satisfies FlowOverlay;
  },
};
