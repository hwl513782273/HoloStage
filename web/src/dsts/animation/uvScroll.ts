// Time-driven diffuse UV scroll for effect meshes: uv = uv0 + frac(time * ScrollSpeedSet1U).
// Dispatched on the uniform (not shader_hash - ~14 models carry it, each a different hash). The
// scrolled UV is the material's only texcoord, so scroll the EMISSIVE too when it shares the
// diffuse's UV channel. A pure lifecycle effect (owns no materials; collect in postDispatch,
// advance offsets in update). RE + the derivation: notes/chr-cel-shader-reference.md.

import * as THREE from 'three';
import { EffectName, type MaterialEffect } from '@shaders/materialEffect';
import { getDstsUniform, isUvDistortMaterial } from '@shaders/shaderRegistry';

/** Canonical UV-scroll velocity uniform (u, v), in UV/sec. */
const SCROLL_UNIFORM = 'ScrollSpeedSet1U';

interface ScrollEntry {
  tex: THREE.Texture;
  su: number;
  sv: number;
}

/** The diffuse texture a scrolling material samples: the standard `.map`, or -
 *  under ChrCel - the ShaderMaterial's aliased `uMap` uniform (whose `.offset`
 *  the shader reads through `uMapOffset`, so mutating it scrolls the diffuse
 *  under cel shading too). Mirrors eyeOverlayScroll's accessor. */
function getScrollTexture(mat: THREE.Material): THREE.Texture | null {
  const std = (mat as THREE.MeshStandardMaterial).map;
  if (std) return std;
  const uMap = (mat as THREE.ShaderMaterial).uniforms?.uMap?.value;
  return (uMap as THREE.Texture | undefined) ?? null;
}

/** The emissive texture a scrolling material samples, or null. Mirrors
 *  `getScrollTexture`: the standard `.emissiveMap`, or ChrCel's aliased
 *  `uEmissiveMap` (whose `.offset` the shader reads through `uEmOffset`). */
function getEmissiveTexture(mat: THREE.Material): THREE.Texture | null {
  const std = (mat as THREE.MeshStandardMaterial).emissiveMap;
  if (std) return std;
  const uEm = (mat as THREE.ShaderMaterial).uniforms?.uEmissiveMap?.value;
  return (uEm as THREE.Texture | undefined) ?? null;
}

/** The UV channel a map is routed to. ChrCel routes per-map via the CHR_*_UV
 *  value defines; a standard material carries the channel on the texture. The
 *  scroll only applies to a map sampled from the SAME texcoord as the diffuse,
 *  because the shader emits exactly one scrolled texcoord. */
function uvChannel(mat: THREE.Material, tex: THREE.Texture, which: 'MAP' | 'EM'): number {
  const def = (mat as THREE.ShaderMaterial).defines as Record<string, unknown> | undefined;
  const routed = def?.[`CHR_${which}_UV`];
  if (routed !== undefined) return Number(routed);
  return tex.channel ?? 0;
}

/** Fractional part in [0, 1) - matches the shader's `frc` and keeps the
 *  accumulated offset from losing float precision over long runtimes. */
function wrap01(x: number): number {
  return x - Math.floor(x);
}

export class UvScrollEffect implements MaterialEffect {
  readonly effectName = EffectName.UvScroll;
  private entries: ScrollEntry[] = [];

  // Never selected by `selectShader`; kept only to satisfy the contract.
  apply(mat: THREE.Material): THREE.Material {
    return mat;
  }

  postDispatch(root: THREE.Object3D): void {
    const byTex = new Map<THREE.Texture, ScrollEntry>();
    // Textures reached by a material that does NOT scroll. A texture is shared by
    // object identity across materials (GLTFLoader dedupes), and we animate the
    // texture's own `offset`, so scrolling one that a static mesh also samples
    // would drag that mesh along. Collected first, then used as a veto below.
    const staticTextures = new Set<THREE.Texture>();
    const scrollers: { mat: THREE.Material; su: number; sv: number }[] = [];

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat) continue;
        // Fire meshes own their full UV animation inside the ChrCel fire path
        // (the ScrollSpeedSet2U noise boil). A few also carry a nonzero
        // ScrollSpeedSet1U (e.g. one Apollomon flame = [-0.3, 0.3]); letting the
        // generic scroll offset-walk their diffuse on top of the boil double-
        // animates the flame. Skip them - the fire path is the single owner.
        if (isUvDistortMaterial(mat)) continue;
        // Gallantmon (X) sword-energy meshes own their full UV handling inside the ChrCel
        // path: effScroll offsets the base UV in-shader, and effMask clamps the base V so
        // the ramp particle doesn't seam into a tip ring. Letting the generic offset-walk
        // run on top would double-scroll the diffuse AND force the texture back to REPEAT
        // (undoing that V-clamp). Skip them - ChrCel is the single owner, same as fire.
        const def = (mat as THREE.ShaderMaterial).defines;
        if (def && ('CHR_HAS_EFF_SCROLL' in def || 'CHR_HAS_EFF_MASK' in def)) continue;
        const speed = getDstsUniform(mat, SCROLL_UNIFORM);
        const scrolls = !!speed && speed.length >= 2 && !(speed[0] === 0 && speed[1] === 0);
        if (!scrolls) {
          const d = getScrollTexture(mat);
          const e = getEmissiveTexture(mat);
          if (d) staticTextures.add(d);
          if (e) staticTextures.add(e);
          continue;
        }
        scrollers.push({ mat, su: speed![0], sv: speed![1] });
      }
    });

    for (const { mat, su, sv } of scrollers) {
      const diffuse = getScrollTexture(mat);
      const targets: THREE.Texture[] = [];
      if (diffuse) targets.push(diffuse);
      // The emissive rides the same scrolled texcoord in-engine, but only when it
      // is routed to the same UV channel as the diffuse - an em atlas on UV1/UV2
      // (eye-overlay projection) is a different texcoord the shader does not scroll.
      const em = getEmissiveTexture(mat);
      if (em && em !== diffuse) {
        const emCh = uvChannel(mat, em, 'EM');
        const mapCh = diffuse ? uvChannel(mat, diffuse, 'MAP') : 0;
        if (emCh === mapCh) targets.push(em);
      }
      for (const tex of targets) {
        if (byTex.has(tex) || staticTextures.has(tex)) continue;
        // A scroll implies a tiling sample - the shader's frac() wraps UV into
        // [0,1). Force REPEAT so the scrolled map tiles instead of smearing
        // its clamped edge. needsUpdate re-applies the sampler params, but only
        // when we actually change them (postDispatch is not per-frame).
        if (tex.wrapS !== THREE.RepeatWrapping || tex.wrapT !== THREE.RepeatWrapping) {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.needsUpdate = true;
        }
        byTex.set(tex, { tex, su, sv });
      }
    }
    this.entries = [...byTex.values()];
  }

  update(dt: number): void {
    for (const e of this.entries) {
      // Advance and wrap. No `needsUpdate`: three.js re-derives the texture
      // matrix (standard materials) / re-uploads the aliased uMapOffset uniform
      // (ChrCel) from `offset` every frame on its own; setting needsUpdate here
      // would force a full texture re-upload per frame.
      //
      // V is negated: the shader samples the diffuse at `1 - (v + frac(t*sv))`,
      // so the animated V component runs opposite our added `offset.y` (the
      // static `1 - v` half is already baked into the exported UVs / flipY and
      // cancels, leaving only the sign of the moving part). U has no such flip
      // (`u + frac(t*su)` in the shader). Confirmed against the in-game swirl.
      const o = e.tex.offset;
      o.x = wrap01(o.x + e.su * dt);
      o.y = wrap01(o.y - e.sv * dt);
    }
  }
}
