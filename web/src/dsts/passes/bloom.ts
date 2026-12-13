// Selective emissive bloom.
//
// In-game, the glow on eyes / gems / weapon-trim is emissive *plus* a bloom
// post-process: bright emissive texels bleed light into their surroundings.
// Plain emissive (already wired by `EmissiveComposer`) only brightens the
// surface itself - it never reads as "this emits light" without the bleed.
//
// A naive scene-wide bloom with a luminance threshold can't do the job here:
// saturated emissive (a pure-red gem is luminance ~0.21) sits below any threshold
// that wouldn't also bloom the lit body. So we bloom *selectively* - render only
// the emissive contribution into a separate HDR buffer, blur that, and add it
// back over the normally-rendered scene. The blur itself is `PyramidBloomPass`, a
// faithful reproduction of the game's equal-weight Gaussian pyramid (RE'd from
// skullmeramon_f18329.rdc; see notes/bloom-pyramid-re.md), not the stock
// threshold-tapered UnrealBloomPass:
//
//   1. Tag every model mesh (except the outline shell) onto BLOOM_LAYER and,
//      for emissive ones, build an unlit proxy material (MeshBasicMaterial
//      whose map = emissiveMap, color = emissive x emissiveIntensity). Unlit
//      + the em atlas's mostly-black content means the proxy outputs the
//      emissive term and nothing else.
//   2. Bloom pass: restrict the camera to BLOOM_LAYER (model only - scene
//      decorations and the outline shell are excluded), swap emissive meshes
//      to their proxies and *every other model mesh to opaque black*, render
//      to a black field, blur. The black meshes contribute no color but DO
//      write depth, so a gem behind an arm/body is occluded in the bloom
//      buffer exactly as it is in the real render - without them the halo
//      leaks through solid geometry (looks like the body went translucent).
//   3. Final pass: render the full scene normally, then additively composite
//      the blurred emissive buffer on top.
//
// Every frame - bloom on or off - runs through `finalComposer`
// (RenderPass -> [bloom mix, toggleable] -> OutputPass). There is no
// `renderer.render()` shortcut: OutputPass must ALWAYS run last so its
// tonemap + sRGB encode is applied consistently to every shading mode. This
// matters for chr-cel, whose raw ShaderMaterial carries no
// `<tonemapping_fragment>`/`<colorspace_fragment>` chunks of its own - its
// linear output is encoded by OutputPass, the same as the built-in cel
// MeshToonMaterial. When bloom is inactive the mix pass is simply disabled, so
// the composer collapses to RenderPass -> OutputPass (nil cost for one model).

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { isOutlineMesh } from '@shaders/effects/outline/outlineInflation';
import { isChrDepthPrepassMesh } from '@shaders/passes/chrDepthPrepass';
import fullscreenVert from './bloom_fullscreen.vert.glsl?raw';
import blurFrag from './bloom_blur.frag.glsl?raw';
import compositeFrag from './bloom_composite.frag.glsl?raw';
import coverageProxyVert from './bloom_coverage_proxy.vert.glsl?raw';
import coverageProxyFrag from './bloom_coverage_proxy.frag.glsl?raw';
import mixFrag from './bloom_mix.frag.glsl?raw';

// ---------------------------------------------------------------------------
// PyramidBloomPass (merged from the former pyramidBloom.ts): a faithful reproduction
// of the game's fire/emissive bloom, RE'd from skullmeramon_f18329.rdc (see
// notes/bloom-pyramid-re.md).
//
// The engine's bloom is a multi-level Gaussian pyramid whose levels are combined with
// EQUAL weight - an energy-balanced, broad, uniform halo. This differs from three's stock
// UnrealBloomPass, which tapers its mip weights ([1,0.8,0.6,0.4,0.2] lerped by radius) into
// a tighter halo. The equal-weight sum is the load-bearing difference; reproducing it is
// the whole point of this pass.
//
// Recovered recipe:
//   - NO bright-pass threshold (the blur shader has zero compare/knee ops); the input is
//     HDR emissive-only, so bright content dominates naturally.
//   - Progressive downsample-blur pyramid of FIVE levels: full -> /2 -> /4 -> /8 -> /16,
//     each a separable Gaussian whose SIGMA widens with depth at a FIXED 16 taps per
//     direction, unit-spaced. Sigmas + tap count + LEVEL COUNT re-measured from four
//     captures (darkdramon_f3460, ancientwisemon_f13704, apollomon_f13544, alphamon_f14562)
//     - all identical. See KERNEL_SIGMAS below. The viewer runs the pyramid at CSS-pixel
//     resolution with taps CSS_TAP_SPACING apart, so the halo keeps one on-screen size
//     and one cost whatever the drawing buffer's pixel ratio.
//   - Combine samples every blurred level with EQUAL weight, scaled by one strength scalar
//     (game: 0.68/level * 0.3 overall, so strength 0.204 over the five-level sum reproduces
//     it exactly - see BLOOM_STRENGTH below).
//
// In the emissive-only bloomComposer path (renderToScreen=false) the pass outputs the
// blurred halo ALONE: the downstream mix pass adds `base + halo`. It must NOT pass the
// emissive readBuffer through - doing so makes the mix `base + emissive + halo`,
// double-adding every emissive source's unblurred (hard-edged) self on top of the scene it
// already lit. Only the straight-to-screen path (renderToScreen=true) blends additively.

// The combine gathers this many blurred levels (game: 5 - full,/2,/4,/8,/16).
const NUM_LEVELS = 5;
// Gaussian SIGMA per level (full, /2, /4, /8, /16). Read out of the game's blur
// constants (cb register 1 of each blur draw, [sigma, sigma, dirX, dirY]),
// identical across all four measured captures. The full chain, by the resolution
// each blur RUNS at:
//   full res:  s3 (H+V) then s5 (H+V)   -- two sequential passes on the finest level
//   /2:        s7 (H+V)
//   /4:        s9 (H+V)
//   /8:        s11 (H+V)
//   /16:       (none - a plain box downsample of the s11 /8 result)
// Our pass runs ONE separable Gaussian per level, so:
//   - L0 (full): 5. The game's two full-res passes compound to ~hypot(3,5)=5.8;
//     the single wider pass (5) is marginally tighter, erring toward the game's
//     look rather than past it.
//   - L1..L3: the measured 7 / 9 / 11.
//   - L4 (/16): the game leaves it unblurred. Our combine still samples a blurred
//     target, so it gets a light 5 purely to keep the coarsest tap from reading
//     blocky; it rides on the /8's inherited s11, so its screen coverage stays
//     near L3's rather than widening past it.
const KERNEL_SIGMAS = [5, 7, 9, 11, 5] as const;
// Taps per direction, per level. The game stores a FIXED 16 coefficients at every
// level regardless of sigma - so its kernel runs out past 3 sigma and the tail
// weights reach ~0.0009, i.e. a fully-resolved Gaussian.
//
// Tap count used to be conflated with sigma (5/7/9/11 taps), which truncated the
// kernel at ONE sigma. Renormalizing that stump - which the shader does - flattens
// it toward a box: a wide, uniform smear rather than a Gaussian falloff, and the
// visible reason our halo read broader than the game's. Sigma sets the falloff;
// the tap count only decides how much of it is actually sampled. Keep them separate.
const KERNEL_TAPS = 16;
// Tap spacing in CSS pixels at radius 1: unit spacing on a 2x drawing buffer, the
// resolution the halo's look is matched at. Halving the spacing of a pyramid that runs at
// CSS resolution gives the same on-screen kernel as unit taps at full 2x resolution.
const CSS_TAP_SPACING = 0.5;

/** Precompute one side of a Gaussian kernel: `taps` coefficients at unit spacing,
 *  shaped by `sigma`. Matches the game's coefficient form exactly - it emits
 *  `0.39894 * exp(-0.5 i^2 / sigma^2) / sigma`, reproducing the captured constants
 *  (sigma 5 -> 0.079788, 0.078208, 0.073654 ...) to six decimals. */
function gaussianCoefficients(sigma: number, taps: number): number[] {
  const coeff: number[] = [];
  for (let i = 0; i < taps; i++) {
    coeff.push((0.39894 * Math.exp((-0.5 * i * i) / (sigma * sigma))) / sigma);
  }
  return coeff;
}

/** Separable Gaussian blur (one axis per pass), tap offsets scaled by `spread`
 *  so the radius slider widens the halo. */
function makeBlurMaterial(sigma: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { KERNEL_TAPS },
    uniforms: {
      colorTexture: { value: null },
      invSize: { value: new THREE.Vector2(0.5, 0.5) },
      direction: { value: new THREE.Vector2(0.5, 0.5) },
      spread: { value: 1.0 },
      gaussianCoefficients: { value: gaussianCoefficients(sigma, KERNEL_TAPS) },
    },
    vertexShader: fullscreenVert,
    fragmentShader: blurFrag,
  });
}

/** Equal-weight combine: sum every blurred level, scale by one strength scalar.
 *  This is the game's recovered composite (no per-level taper). */
function makeCompositeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: { NUM_LEVELS },
    uniforms: {
      blurTexture1: { value: null },
      blurTexture2: { value: null },
      blurTexture3: { value: null },
      blurTexture4: { value: null },
      blurTexture5: { value: null },
      bloomStrength: { value: 1.0 },
    },
    vertexShader: fullscreenVert,
    fragmentShader: compositeFrag,
  });
}

/**
 * Multi-level equal-weight Gaussian bloom. API-compatible with the subset of
 * UnrealBloomPass that the controller below drives: `strength`, `radius`, `setSize`,
 * `dispose`, and the additive-over-readBuffer render contract.
 */
class PyramidBloomPass extends Pass {
  strength: number;
  radius: number;
  /** Drawing-buffer pixels per CSS pixel; level 0 runs at buffer size / pixelRatio. */
  private pixelRatio = 1;
  private readonly bufferSize = new THREE.Vector2();
  private readonly resolution: THREE.Vector2;
  private readonly clearColor = new THREE.Color(0, 0, 0);

  private readonly rtHorizontal: THREE.WebGLRenderTarget[] = [];
  private readonly rtVertical: THREE.WebGLRenderTarget[] = [];
  private readonly blurMaterials: THREE.ShaderMaterial[] = [];
  private readonly compositeMaterial: THREE.ShaderMaterial;
  private readonly blendMaterial: THREE.ShaderMaterial;
  private readonly copyUniforms: Record<string, THREE.IUniform>;
  private readonly fsQuad: FullScreenQuad;

  private readonly _oldClearColor = new THREE.Color();
  private _oldClearAlpha = 1;

  constructor(resolution: THREE.Vector2, strength: number, radius: number) {
    super();
    this.strength = strength;
    this.radius = radius;
    this.resolution = new THREE.Vector2(resolution.x, resolution.y);

    // Level i lives at res / 2^i. These sizes are placeholders: setSize gives the real
    // ones as soon as the composer adds the pass.
    let resx = this.resolution.x;
    let resy = this.resolution.y;
    for (let i = 0; i < NUM_LEVELS; i++) {
      const h = new THREE.WebGLRenderTarget(resx, resy, { type: THREE.HalfFloatType });
      h.texture.name = `PyramidBloom.h${i}`;
      h.texture.generateMipmaps = false;
      this.rtHorizontal.push(h);

      const v = new THREE.WebGLRenderTarget(resx, resy, { type: THREE.HalfFloatType });
      v.texture.name = `PyramidBloom.v${i}`;
      v.texture.generateMipmaps = false;
      this.rtVertical.push(v);

      const blur = makeBlurMaterial(KERNEL_SIGMAS[i]);
      blur.uniforms.invSize.value = new THREE.Vector2(1 / resx, 1 / resy);
      this.blurMaterials.push(blur);

      resx = Math.round(resx / 2);
      resy = Math.round(resy / 2);
    }

    this.compositeMaterial = makeCompositeMaterial();
    this.compositeMaterial.uniforms.blurTexture1.value = this.rtVertical[0].texture;
    this.compositeMaterial.uniforms.blurTexture2.value = this.rtVertical[1].texture;
    this.compositeMaterial.uniforms.blurTexture3.value = this.rtVertical[2].texture;
    this.compositeMaterial.uniforms.blurTexture4.value = this.rtVertical[3].texture;
    this.compositeMaterial.uniforms.blurTexture5.value = this.rtVertical[4].texture;

    // Additive blend of the combined halo over the input (drop-in for
    // UnrealBloomPass's final blend step).
    this.copyUniforms = THREE.UniformsUtils.clone(CopyShader.uniforms);
    this.blendMaterial = new THREE.ShaderMaterial({
      uniforms: this.copyUniforms,
      vertexShader: CopyShader.vertexShader,
      fragmentShader: CopyShader.fragmentShader,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
    });

    this.enabled = true;
    this.needsSwap = false;
    this.fsQuad = new FullScreenQuad(undefined);
  }

  /** Radius -> tap-offset spread in level texels (wider = broader halo). The game samples
   *  its taps at UNIT spacing (offset = i pixels, no scale uniform in the blur constants);
   *  radius 1, the default `BLOOM_RADIUS`, puts them CSS_TAP_SPACING apart. `radius` maps DIRECTLY to spread
   *  (no floor) so radius 0 collapses the per-level blur to zero, letting the
   *  Radius slider dial the halo down to just the pyramid's structural mip glow
   *  (and screenshots render radius 0 for a clean transparent background). */
  private spreadForRadius(): number {
    return this.radius * CSS_TAP_SPACING;
  }

  setPixelRatio(pixelRatio: number): void {
    this.pixelRatio = pixelRatio;
    this.setSize(this.bufferSize.x, this.bufferSize.y);
  }

  /** `width`/`height` are drawing-buffer pixels, as the composer passes them. */
  setSize(width: number, height: number): void {
    this.bufferSize.set(width, height);
    let resx = Math.max(1, Math.round(width / this.pixelRatio));
    let resy = Math.max(1, Math.round(height / this.pixelRatio));
    for (let i = 0; i < NUM_LEVELS; i++) {
      this.rtHorizontal[i].setSize(resx, resy);
      this.rtVertical[i].setSize(resx, resy);
      this.blurMaterials[i].uniforms.invSize.value = new THREE.Vector2(1 / resx, 1 / resy);
      resx = Math.round(resx / 2);
      resy = Math.round(resy / 2);
    }
  }

  render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    renderer.getClearColor(this._oldClearColor);
    this._oldClearAlpha = renderer.getClearAlpha();
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(this.clearColor, 0);

    const spread = this.spreadForRadius();

    // Progressive downsample-blur pyramid. Level 0 reads the full-res input; each
    // deeper level reads the previous level's (smaller) blurred output.
    let input = readBuffer.texture;
    for (let i = 0; i < NUM_LEVELS; i++) {
      const blur = this.blurMaterials[i];
      blur.uniforms.spread.value = spread;

      blur.uniforms.colorTexture.value = input;
      blur.uniforms.direction.value = PyramidBloomPass.DirectionX;
      this.fsQuad.material = blur;
      renderer.setRenderTarget(this.rtHorizontal[i]);
      renderer.clear();
      this.fsQuad.render(renderer);

      blur.uniforms.colorTexture.value = this.rtHorizontal[i].texture;
      blur.uniforms.direction.value = PyramidBloomPass.DirectionY;
      renderer.setRenderTarget(this.rtVertical[i]);
      renderer.clear();
      this.fsQuad.render(renderer);

      input = this.rtVertical[i].texture;
    }

    // Equal-weight combine of all levels into the finest horizontal target.
    this.compositeMaterial.uniforms.bloomStrength.value = this.strength;
    this.fsQuad.material = this.compositeMaterial;
    renderer.setRenderTarget(this.rtHorizontal[0]);
    renderer.clear();
    this.fsQuad.render(renderer);

    // Output the combined halo. Composer path (renderToScreen=false, our selective-
    // bloom use): the halo ALONE - clear the emissive readBuffer first so the halo
    // REPLACES it (the additive blend then lands on black), and the mix pass adds
    // `base + halo`. Passing the emissive readBuffer through would double-add every
    // emissive source's unblurred self (see the header). Straight-to-screen path:
    // blend additively over the already-drawn scene.
    this.copyUniforms.tDiffuse.value = this.rtHorizontal[0].texture;
    this.fsQuad.material = this.blendMaterial;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(readBuffer);
      renderer.clear(); // drop the emissive passthrough; the additive halo lands on black
    }
    this.fsQuad.render(renderer);

    renderer.setClearColor(this._oldClearColor, this._oldClearAlpha);
    renderer.autoClear = oldAutoClear;
  }

  dispose(): void {
    for (const rt of this.rtHorizontal) rt.dispose();
    for (const rt of this.rtVertical) rt.dispose();
    for (const m of this.blurMaterials) m.dispose();
    this.compositeMaterial.dispose();
    this.blendMaterial.dispose();
    this.fsQuad.dispose();
  }

  static readonly DirectionX = new THREE.Vector2(1.0, 0.0);
  static readonly DirectionY = new THREE.Vector2(0.0, 1.0);
}

// ---------------------------------------------------------------------------
// Selective-bloom controller (the original bloom.ts).

// Layer 0 is the default everything-renders layer. Model meshes additionally
// opt into layer 1 so the bloom pass can isolate the model (no scene
// decorations, no outline shell) with `camera.layers.set`.
const BLOOM_LAYER = 1;

// Starting point - gentle, since the bloom buffer already contains only the
// emissive term (no threshold needed; we want all of it to bleed a little).
// Exported so the RenderModule seeds its Strength/Radius sliders with the
// same defaults the controller starts at. The Strength slider multiplies
// BLOOM_STRENGTH, so the default halo brightness lives here; calibrated against
// in-game Field Guide reference (the game's halo is dimmer / travels less than a
// naive emissive bloom).
// The game's combine constants, read off the bloom composite draw (darkdramon_f3460
// eid 1205, the pass that samples the full-res scene + all 4 blurred mips at once),
// identical across four measured captures:
//   cb[1] = [0.68, 0.68, 0.68, 0.68]   per-level weight, equal across the pyramid
//   cb[0].x = 0.3                      overall scale on the summed halo
// PyramidBloomPass sums its levels at weight 1.0 and applies `strength` to the total,
// so strength = 0.68 * 0.3 reproduces the game's per-level-weighted, overall-scaled
// sum exactly (its five-level combine against our five-level pyramid).
//
// This was 0.4 - eyeballed against Field Guide reference before the constants were
// recovered - nearly 2x too strong. The over-bright halo was measurable on Darkdramon:
// bloom accounted for 61% of every lit pixel in the frame (711k lit with it on, 276k
// off), spilling enough light to fill the DARK feather gaps between his wing plumes
// and read the whole wing as one solid white mass. The game keeps those gaps dark
// (27.9% near-white / 23.3% dark over the wing region, against our 59.4% / 5.2%).
const GAME_LEVEL_WEIGHT = 0.68;
const GAME_OVERALL_SCALE = 0.3;
export const BLOOM_STRENGTH = GAME_LEVEL_WEIGHT * GAME_OVERALL_SCALE;
// Default radius. PyramidBloomPass maps radius DIRECTLY to blur spread, so 1.0 is the
// game-faithful spread (see CSS_TAP_SPACING). The Radius slider multiplies
// this, so slider 0 -> spread 0 (per-level blur off).
export const BLOOM_RADIUS = 1.0;

interface BloomMesh {
  mesh: THREE.Mesh;
  /** Unlit emissive-only stand-in (matching `mesh.material`'s array shape)
   *  for emissive meshes; `null` for non-emissive model meshes, which render
   *  as a shared opaque-black material during the bloom pass purely to write
   *  occluding depth. */
  proxy: THREE.Material | THREE.Material[] | null;
  /** Real material, restored after the bloom pass. */
  saved: THREE.Material | THREE.Material[];
  /** True for a fire-glow layer, whose "proxy" IS its own emissive-only glow
   *  material (it already outputs `emissive x EmissiveIntensity x EmissiveSampler`,
   *  flame-shaped). NOT disposed here - FireCompositeEffect owns it. */
  selfProxy?: boolean;
}

/** Dispose proxy materials, skipping `shared` (the controller's reused
 *  opaque-black occluder, which may appear in a multi-material proxy array
 *  and is disposed once on teardown). */
function disposeProxy(entry: BloomMesh, shared: THREE.Material): void {
  if (!entry.proxy || entry.selfProxy) return; // self-proxies are the live glow material - not ours to free
  const mats = Array.isArray(entry.proxy) ? entry.proxy : [entry.proxy];
  for (const m of mats) if (m !== shared) m.dispose();
}

// Outline shells are excluded from the bloom pass - darkening the shell to black
// would occlude the whole model and kill every glow. Uses the canonical
// `isOutlineMesh` (shader_hash-based) so it holds on gltfpack-optimized models
// where mesh names are stripped.

export interface BloomController {
  setEnabled(on: boolean): void;
  isEnabled(): boolean;
  /** Halo intensity (PyramidBloomPass strength - equal-weight combine scalar). */
  setStrength(n: number): void;
  /** Halo spread (PyramidBloomPass radius - Gaussian tap-offset spread). */
  setRadius(n: number): void;
  /** Hold the halo out over empty background (its alpha is masked by subject
   *  coverage). Toggled on only for transparent screenshots. */
  setHaloHoldout(on: boolean): void;
  setSize(width: number, height: number): void;
  /** Follow a change to the renderer's pixel ratio. */
  setPixelRatio(pixelRatio: number): void;
  /** Render into an off-screen buffer at `pixelRatio` (buffer pixels per CSS pixel)
   *  instead of the canvas, until called with null, which goes back to the canvas at
   *  the renderer's pixel ratio. The halo keeps its on-screen shape at any ratio. */
  setOffscreen(pixelRatio: number | null): void;
  /** The last off-screen frame (half-float RGBA, rows bottom-up), or null when
   *  rendering to the canvas. */
  offscreenTarget(): THREE.WebGLRenderTarget | null;
  /** Re-scan `root` for emissive meshes (call after a model loads and the
   *  texture composers have run). Disposes proxies from the previous model. */
  refresh(root: THREE.Object3D): void;
  /** Render one frame through the composer: RenderPass -> [bloom mix when
   *  enabled + emissive present] -> OutputPass (always last). With `output`, the
   *  OutputPass writes into that target instead of the canvas: the same pass, so an
   *  8-bit target holds exactly the bytes the canvas would. Ignores setOffscreen. */
  render(output?: THREE.WebGLRenderTarget): void;
  dispose(): void;
}

/** A material is an emissive bloom source when it actually emits: a bound
 *  emissive map, a non-zero intensity, and a non-black tint. Flat-color
 *  emissive (no map) is skipped - it would bloom the whole mesh, not the
 *  glowing texels. */
function isEmissiveSource(mat: THREE.Material): mat is THREE.MeshStandardMaterial {
  // The fire LIT body (ChrCel core B / soft body A, CHR_HAS_UV_DISTORT) is NOT a
  // bloom proxy source: bloom for fire comes from the separate emissive-only glow
  // layer (C), tagged `fireGlow` + self-rendered in the bloom pass (see refresh).
  // A MeshBasicMaterial proxy of the lit body would bloom its orange flame RGB.
  const def = (mat as THREE.ShaderMaterial).defines;
  if (def && 'CHR_HAS_UV_DISTORT' in def) return false;
  const std = mat as THREE.MeshStandardMaterial;
  if (!(std.emissive instanceof THREE.Color)) return false;
  if (!std.emissiveMap) return false;
  if ((std.emissiveIntensity ?? 0) <= 0) return false;
  const e = std.emissive;
  return e.r > 0 || e.g > 0 || e.b > 0;
}

/** Unlit stand-in that outputs only the material's emissive term:
 *  `emissiveMap x (emissive x emissiveIntensity)`. MeshBasicMaterial samples
 *  the (sRGB) map and multiplies by the (linear) color, matching the
 *  in-shader emissive combine. Skinning is applied automatically on
 *  SkinnedMesh geometry. */
function makeProxy(std: THREE.MeshStandardMaterial): THREE.Material {
  const color = std.emissive.clone().multiplyScalar(std.emissiveIntensity ?? 1);
  return new THREE.MeshBasicMaterial({
    map: std.emissiveMap,
    color,
    // Opaque + depth-writing in the bloom buffer: black where the em atlas is
    // black, emissive where it's bright, and always occluding geometry behind
    // it. Keep alphaTest so cutout meshes don't write depth through their
    // holes.
    transparent: false,
    depthWrite: true,
    alphaTest: std.alphaTest,
    side: std.side,
  });
}

// Coverage-masked emissive proxy for a TRANSPARENT emissive mesh (alpha_mode
// BLEND). The opaque `makeProxy` bloomed such a mesh's whole bounding quad,
// because its emissive atlas is uniformly bright with a full-opaque alpha (the
// centarumon `nuno` tail). The actual cloth shape lives in the DIFFUSE alpha -
// what the ChrCel BLEND path outputs as coverage - so mask the emissive by it.
// Transparent + depthWrite off: a translucent surface must not hard-occlude the
// halos behind it. Rendered over the black-cleared bloom buffer with
// NormalBlending, the output resolves to `emissive x coverage`.
// The coverage-masked emissive proxy shaders live in bloom_coverage_proxy.{vert,frag}.glsl
// (coverageProxyVert / coverageProxyFrag imports).

/** The texture whose ALPHA is a ChrCel/standard material's coverage: the ChrCel
 *  diffuse lives in `uniforms.uMap`, a plain material's in `.map`. */
function coverageTexture(mat: THREE.Material): THREE.Texture | null {
  const u = (mat as THREE.ShaderMaterial).uniforms?.uMap?.value as THREE.Texture | undefined;
  if (u && u.isTexture) return u;
  const std = mat as THREE.MeshStandardMaterial;
  return std.map ?? null;
}

/** Coverage-masked emissive proxy: `emissive x diffuse-coverage`. `opaque` picks the
 *  variant - BLEND meshes get a soft transparent halo (centarumon nuno); MASK meshes
 *  (alpha-test cutout, e.g. hair) get an OPAQUE, depth-writing halo that discards below
 *  the cutout threshold, so the bloom follows the diffuse coverage rather than the
 *  broadly-opaque emissive atlas alpha the old `makeProxy` keyed on (red-to-the-edge). */
function makeCoverageProxy(
  std: THREE.MeshStandardMaterial,
  coverage: THREE.Texture,
  skinned: boolean,
  opaque = false,
): THREE.ShaderMaterial {
  const defines: Record<string, string> = {};
  if (skinned) defines.USE_SKINNING = '';
  if (opaque) defines.COVERAGE_OPAQUE = '';
  return new THREE.ShaderMaterial({
    defines,
    uniforms: {
      uEmis: { value: std.emissiveMap ?? coverage },
      uCoverage: { value: coverage },
      uEmisColor: { value: std.emissive.clone().multiplyScalar(std.emissiveIntensity ?? 1) },
      uAlphaTest: { value: std.alphaTest || 0 },
    },
    vertexShader: coverageProxyVert,
    fragmentShader: coverageProxyFrag,
    transparent: !opaque,
    depthWrite: opaque,
    side: std.side,
  });
}

export function createBloom(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
): BloomController {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());

  // HDR targets so emissive x intensity can exceed 1.0 and bloom strongly;
  // the final OutputPass converts back to the display color space.
  const bloomComposer = new EffectComposer(
    renderer,
    new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType }),
  );
  bloomComposer.renderToScreen = false;
  const bloomRenderPass = new RenderPass(scene, camera);
  // Black field: anything not rendered (i.e. every non-emissive mesh, which
  // isn't on BLOOM_LAYER) contributes zero bloom.
  bloomRenderPass.clearColor = new THREE.Color(0, 0, 0);
  bloomRenderPass.clearAlpha = 0;
  const pyramidBloom = new PyramidBloomPass(
    new THREE.Vector2(size.x, size.y),
    BLOOM_STRENGTH,
    BLOOM_RADIUS,
  );
  bloomComposer.addPass(bloomRenderPass);
  bloomComposer.addPass(pyramidBloom);

  const mixPass = new ShaderPass(
    new THREE.ShaderMaterial({
      uniforms: {
        baseTexture: { value: null },
        bloomTexture: { value: bloomComposer.renderTarget2.texture },
        // 1.0 = hold-out matte: the halo only contributes alpha where the
        // subject is behind it (transparent screenshots). Default 0.0 keeps the
        // on-screen behavior (halo bleeds into a transparent background).
        haloHoldout: { value: 0.0 },
      },
      vertexShader: fullscreenVert,
      fragmentShader: mixFrag,
    }),
    'baseTexture',
  );

  const finalComposer = new EffectComposer(
    renderer,
    new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType }),
  );
  const outputPass = new OutputPass();
  finalComposer.addPass(new RenderPass(scene, camera));
  finalComposer.addPass(mixPass);
  finalComposer.addPass(outputPass);

  const pixelRatio = renderer.getPixelRatio();
  pyramidBloom.setPixelRatio(pixelRatio);
  bloomComposer.setPixelRatio(pixelRatio);
  finalComposer.setPixelRatio(pixelRatio);

  let enabled = true;
  let offscreen = false;
  // Every non-outline model mesh; `proxy` is non-null only for emissive ones.
  let meshes: BloomMesh[] = [];
  let emissiveCount = 0;
  // Shared opaque-black stand-in for non-emissive model meshes: contributes
  // no color to the bloom buffer but writes occluding depth.
  const darkMaterial = new THREE.MeshBasicMaterial({ color: 0x000000 });

  function clearMeshes(): void {
    for (const m of meshes) {
      m.mesh.layers.disable(BLOOM_LAYER);
      disposeProxy(m, darkMaterial);
    }
    meshes = [];
    emissiveCount = 0;
  }

  return {
    setEnabled(on: boolean): void {
      enabled = on;
    },
    isEnabled(): boolean {
      return enabled;
    },
    setStrength(n: number): void {
      pyramidBloom.strength = n;
    },
    setRadius(n: number): void {
      pyramidBloom.radius = n;
    },
    setHaloHoldout(on: boolean): void {
      mixPass.uniforms.haloHoldout.value = on ? 1.0 : 0.0;
    },
    setSize(width: number, height: number): void {
      bloomComposer.setSize(width, height);
      finalComposer.setSize(width, height);
    },
    setPixelRatio(pixelRatio: number): void {
      pyramidBloom.setPixelRatio(pixelRatio);
      bloomComposer.setPixelRatio(pixelRatio);
      finalComposer.setPixelRatio(pixelRatio);
    },
    setOffscreen(pixelRatio: number | null): void {
      offscreen = pixelRatio !== null;
      this.setPixelRatio(pixelRatio ?? renderer.getPixelRatio());
      finalComposer.renderToScreen = !offscreen;
    },
    offscreenTarget(): THREE.WebGLRenderTarget | null {
      // The composer swaps after its last pass, so the frame is in the read buffer.
      return offscreen ? finalComposer.readBuffer : null;
    },
    refresh(root: THREE.Object3D): void {
      clearMeshes();
      root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh || isOutlineMesh(mesh)) return;
        // A mesh hidden from the main pass must not bloom - otherwise its emissive
        // proxy still glows even though the model never shows it. Two hide styles:
        // `mesh.visible = false` (flame/eye-shine/outline/user-hidden) and a
        // material-level `visible = false` (the fb runtime-effect anchors, lash
        // rows). Skip both; a mesh with EVERY material hidden contributes nothing.
        if (!mesh.visible) return;
        // Eff-card depth-prepass sibling: it must join the bloom pass as a
        // DEPTH-ONLY occluder, rendering with its own material (colorWrite off).
        //
        // This buffer is cleared to black WITH a fresh depth buffer, so the depth
        // the main pass laid down does not carry over. Its eff card draws with
        // depthFunc EQUAL, so without the sibling re-seeding depth here the card
        // tests against cleared depth (1.0), fails at every pixel and contributes
        // NO bloom at all - the cards' glow vanished entirely and the bloom toggle
        // went inert. Re-rendering the sibling reproduces the prepass inside the
        // bloom buffer, so the card passes EQUAL exactly where it does on screen.
        //
        // It is NOT an emissive source: colorWrite is off, so it adds no light, and
        // it must not bump emissiveCount (that gates whether the bloom pass runs).
        // Pushing it with its own material rather than the shared darkMaterial is
        // what keeps colorWrite off - darkMaterial would write black and occlude.
        if (isChrDepthPrepassMesh(mesh)) {
          mesh.layers.enable(BLOOM_LAYER);
          meshes.push({ mesh, proxy: mesh.material, saved: mesh.material, selfProxy: true });
          return;
        }
        const allMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        if (allMats.length > 0 && allMats.every((m) => m != null && m.visible === false)) return;
        // Fire-glow layer: its own material already outputs the emissive-only blue,
        // flame-shaped, so it IS its bloom proxy (self-render in the pass). Bloom
        // then blurs that hard-edged glow into the game's soft luminous halo.
        if ((mesh.userData as { fireGlow?: boolean }).fireGlow === true) {
          mesh.layers.enable(BLOOM_LAYER);
          meshes.push({ mesh, proxy: mesh.material, saved: mesh.material, selfProxy: true });
          emissiveCount++;
          return;
        }
        // Bloom self-proxy cards (GraceNovamon ef_505/506/507 energy overlays): the
        // material outputs a bright animated blue-HDR colour with no .emissiveMap, so
        // isEmissiveSource can't see it - same case as the fire glow / flat-emissive
        // cards, but the colour is an animated texture rather than a flat constant. The
        // recipe flags it (compose.bloomSelfProxy -> mesh.userData); self-render its HDR
        // output over the black buffer so bloom clamps the blue HDR to a white core.
        if ((mesh.userData as { bloomSelfProxy?: boolean }).bloomSelfProxy === true) {
          mesh.layers.enable(BLOOM_LAYER);
          meshes.push({ mesh, proxy: mesh.material, saved: mesh.material, selfProxy: true });
          emissiveCount++;
          return;
        }
        // Unlit additive emissive core (fb_03/fb_04, CHR_HAS_UNLIT_EMISSIVE): the
        // ChrCel material already outputs ONLY its emissive term, additively, so it
        // IS its own bloom proxy - self-render it over the black bloom buffer exactly
        // like the fire-glow layer. isEmissiveSource can't recognize it (a ChrCel
        // ShaderMaterial carries no .emissiveMap/.emissive), so without this branch
        // the cores never enter the bloom pass and read dim (their bright whites stay
        // below the flame layers' bloomed whites). Must precede the transparent skip
        // below - the cores are now transparent (additive) and would be dropped there.
        {
          const single = Array.isArray(mesh.material) ? null : mesh.material;
          const def = (single as THREE.ShaderMaterial | null)?.defines;
          // Eff cards (CHR_HAS_FLAT_EMISSIVE) are the same case: their emissive is a
          // FLAT constant with no atlas, so isEmissiveSource - which requires a bound
          // .emissiveMap - can never see them, and they entered the pass as black
          // occluders contributing nothing. They ARE their own proxy: the material
          // already outputs the emissive term, shaped by the dither + its blended
          // alpha, so self-rendering blooms exactly the surviving texels rather than
          // the whole quad (the reason flat-color emissive is skipped generally).
          // This is why Slayerdramon's sword looked right and these did not - his
          // card binds a real em atlas (LightPixelProj), so it passed the test.
          // Must precede the transparent skip: these are transparent now.
          // CHR_HAS_FLAT_EMISSIVE_ONLY (MachGaogamon jet vents) is the same case with
          // one twist: it is OPAQUE (not a dithered card) and its whole cone is a
          // uniform white-hot constant, so self-rendering blooms the entire cone - which
          // is exactly the "white-hot core" glow we want. Its emissive is a flat constant
          // with no atlas, so isEmissiveSource can't see it either; without this it stayed
          // a flat non-blooming blue. See the white-hot lift in chrCel.ts.
          if (
            def &&
            ('CHR_HAS_UNLIT_EMISSIVE' in def ||
              'CHR_HAS_FLAT_EMISSIVE' in def ||
              'CHR_HAS_FLAT_EMISSIVE_ONLY' in def)
          ) {
            mesh.layers.enable(BLOOM_LAYER);
            meshes.push({ mesh, proxy: mesh.material, saved: mesh.material, selfProxy: true });
            emissiveCount++;
            return;
          }
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        // Transparent geometry (alpha_mode BLEND cloth, glass) can't join the
        // bloom pass on the opaque path: the pass models occlusion with opaque
        // black depth-writers and emissive with opaque proxies (makeProxy forces
        // `transparent:false`), both valid only for opaque meshes. Rendered
        // opaque, a transparent mesh either hard-occludes the halos behind it or
        // self-blooms its whole bounding quad (the centarumon `nuno` tail: an
        // emissive + BLEND cloth with a uniformly-bright emissive atlas). A
        // transparent EMISSIVE mesh instead gets a coverage-masked proxy so its
        // halo follows the real cloth shape (the diffuse alpha), transparent +
        // non-occluding; a transparent non-emissive mesh is skipped entirely
        // (halos pass through - a translucent surface barely occludes). The
        // fire-glow layer is the intended transparent exception, handled above.
        if (mats.every((m) => m && m.transparent)) {
          const single = Array.isArray(mesh.material) ? null : mesh.material;
          const coverage = single ? coverageTexture(single) : null;
          if (single && coverage && isEmissiveSource(single)) {
            mesh.layers.enable(BLOOM_LAYER);
            meshes.push({
              mesh,
              proxy: makeCoverageProxy(single, coverage, (mesh as THREE.SkinnedMesh).isSkinnedMesh),
              saved: mesh.material,
            });
            emissiveCount++;
          }
          return;
        }
        const emissive = mats.some((m) => m && isEmissiveSource(m));
        // A non-occluding overlay (fire body/ring: opaque but depthWrite OFF in the
        // main pass) must NOT become an opaque-black depth-occluder in the bloom
        // buffer. As a black writer it would CUT the bloom of any glow behind it, so
        // a body flame passing in front of the head fireball erased the fireball's
        // halo - reading as the flame "darkening" the ball (flames don't darken each
        // other because their glow is a self-proxy, above). It writes no depth in the
        // real render, so it occludes nothing here either - skip it. Solid geometry
        // (gem-behind-arm occlusion) keeps depthWrite on and is unaffected.
        if (!emissive && mats.every((m) => m && (m as THREE.Material).depthWrite === false)) return;
        // Emissive submeshes get a real proxy; non-emissive submeshes on the
        // same mesh render black (they only need to occlude). The proxy
        // mirrors the array shape so multi-material meshes keep their submesh
        // boundaries during the bloom pass.
        let proxy: THREE.Material | THREE.Material[] | null = null;
        if (emissive) {
          const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh === true;
          const proxyOf = (m: THREE.Material): THREE.Material => {
            if (!isEmissiveSource(m)) return darkMaterial;
            // MASK cutout emissive (alpha-test, e.g. hair): the coverage lives in the
            // DIFFUSE alpha, not the broadly-opaque emissive atlas alpha the plain
            // proxy keys on (which bloomed the whole quad - red to the mesh edge, hard-
            // cut at the silhouette). Mask the emissive by the diffuse cutout instead,
            // opaque + depth-writing so it still occludes. Fully-opaque emissive
            // (alphaTest 0: gems/eyes) and same-atlas emissive keep the plain proxy.
            const std = m as THREE.MeshStandardMaterial;
            const cov = coverageTexture(m);
            if (std.alphaTest > 0 && cov && cov !== std.emissiveMap) {
              return makeCoverageProxy(std, cov, skinned, true);
            }
            return makeProxy(m);
          };
          proxy = Array.isArray(mesh.material)
            ? mesh.material.map(proxyOf)
            : proxyOf(mesh.material);
          emissiveCount++;
        }
        mesh.layers.enable(BLOOM_LAYER);
        meshes.push({ mesh, proxy, saved: mesh.material });
      });
    },
    render(output?: THREE.WebGLRenderTarget): void {
      // Bloom contributes only when enabled AND the model actually has emissive
      // meshes. When it does, render the emissive-only HDR buffer first and let
      // the mix pass add the blurred halo; otherwise skip the bloom buffer and
      // disable the mix pass so the composer is just RenderPass -> OutputPass.
      const bloomActive = enabled && emissiveCount > 0;
      if (bloomActive) {
        const savedLayerMask = camera.layers.mask;
        const savedBackground = scene.background;
        // Emissive-only HDR buffer: emissive meshes -> proxy, every other model
        // mesh -> opaque black (depth-only occluder).
        for (const m of meshes) {
          m.saved = m.mesh.material;
          m.mesh.material = m.proxy ?? darkMaterial;
        }
        camera.layers.set(BLOOM_LAYER);
        scene.background = null;
        bloomComposer.render();
        // Restore the full scene before the final composite.
        scene.background = savedBackground;
        camera.layers.mask = savedLayerMask;
        for (const m of meshes) m.mesh.material = m.saved;
      }
      mixPass.enabled = bloomActive;
      if (!output) {
        finalComposer.render();
        return;
      }
      // The composer stops before OutputPass, leaving the linear frame in its read
      // buffer; OutputPass then encodes it into `output`.
      const savedToScreen = finalComposer.renderToScreen;
      finalComposer.renderToScreen = false;
      outputPass.enabled = false;
      try {
        finalComposer.render();
      } finally {
        outputPass.enabled = true;
        finalComposer.renderToScreen = savedToScreen;
      }
      const prev = renderer.getRenderTarget();
      outputPass.renderToScreen = false;
      outputPass.render(renderer, output, finalComposer.readBuffer, 0, false);
      renderer.setRenderTarget(prev);
    },
    dispose(): void {
      clearMeshes();
      darkMaterial.dispose();
      bloomComposer.dispose();
      finalComposer.dispose();
      pyramidBloom.dispose();
    },
  };
}
