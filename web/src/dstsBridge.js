// dstsBridge.js — HoloStage ← dsts-viewer 游戏 shader 管线桥（1.3.5.20c 阶段1）
//
// 职责：把 dsts-viewer 的 EffectsManager 生命周期嫁接到 HoloStage 的载入/渲染流程：
//   1. attach(gltf) — 载入后跑 dsts-viewer 的载入管线（贴图合成器 → 眼睛叠加烘焙 →
//      两张遮罩 → 特征贴图 → 环境立方体 → toon CLUT → uniform 轨迹），再 setRoot 交给
//      manager 按 selectShader 分发换装游戏 shader。
//   2. setMode('chr-cel' | 'none') — 全彩=chr-cel（游戏原 shader），线框=none（还原原始
//      材质，配合 applyWireMaterials 换装）。
//   3. tick(dt) — 每帧推进 fireClock（uv_distort/flow 纹理动画时钟）+ fan-out lifecycle
//      effect 的 update（UV 滚动/材质曲线）。
//   4. relight() — HoloStage 灯组变化后重算 ChrCel 的 SH 环境均匀量（lightingRig）。
//
// 依赖解析逻辑（resolveEyeShineMask / resolveChrSpecMask）从 dsts-viewer viewer.ts
// 逐句搬来的，行为同口径。
import * as THREE from "three";
import { EffectsManager } from "./dsts/manager";
import { computeLightingRig } from "./dsts/inputs/lightingRig";
import { celClutFromGltf } from "./dsts/inputs/celClut";
import { chrEnvFromGltf } from "./dsts/inputs/chrEnv";
import { applyTextureComposers } from "./dsts/textures/textureComposers";
import { bakeEyeOverlay } from "./dsts/textures/eyeOverlayBake";
import { stampUniformTracks } from "./dsts/animation/uniformTracks";
import { resolveFeatureTextures } from "./dsts/effects/body_cel/resolveFeatures";
import { BODY_CEL_FEATURES } from "./dsts/effects/body_cel/pipeline";
import { EyeOverlayScrollEffect } from "./dsts/animation/eyeOverlayScroll";
import { UvScrollEffect } from "./dsts/animation/uvScroll";
import { UniformAnimEffect } from "./dsts/animation/uniformAnim";
import { BillboardEffect } from "./dsts/animation/billboardEffect";
import { isMatcapMaterial, getDstsTextureIndex } from "./dsts/shaderRegistry";

export function createDstsBridge(opts) {
  var camera = opts.camera;
  var lights = opts.lights || [];           // HoloStage 灯数组（lightingRig 从这合成）
  var intensityOf = opts.intensityOf;       // 可选：灯强度映射（DSTS 预设）
  var onApplied = opts.onApplied;           // 可选：每次 applyAll 后回调（HoloStage 用来刷新 bloom 等氛围参数）
  var beforeSnapshot = opts.beforeSnapshot; // 可选：manager 快照前回调（HoloStage 先还原线框换装的材质，
                                            // 否则快照抓到 dynWireMat，dispatch 后 tex=纯白——实测踩坑）

  var deps = {
    camera: camera,
    envCube: null,                 // 每模型 chr_env 立方体贴图（bake 在 glb 里）
    clock: new THREE.Clock(),
    fireClock: { value: 0 },       // 纹理动画时钟：每帧 tick 里推进
    ditherCoverage: { value: 0 },  // 抖动覆盖率诊断开关，恒 0=正常渲染
    eyeExpressionRow: 0,
    eyeExpressionRowsTotal: 4,
    eyeShineMask: null,
    chrSpecMask: null,
    glowRimEnabled: false,         // 内发光 rim：游戏默认休眠（viewer.ts BAKED 口径）
    outlineTint: 0x000000,
    outlineThicknessScale: 1,
    celClut: null,
    flameEffectsVisible: true,
    flameBodyVisible: true,
    eyeShineVisible: true,
    lightingRig: null,
  };

  var manager = new EffectsManager(deps);
  // lifecycle effect 注册清单照抄 viewer.ts（FireComposite/ChrDepthPrepass 属阶段2，暂不注册）
  manager.register(new EyeOverlayScrollEffect());
  manager.register(new UvScrollEffect());
  manager.register(new UniformAnimEffect());
  manager.register(new BillboardEffect());

  var currentGltf = null;
  // 诊断状态：attach 流程的错误/进度暴露到 window，供 HOLO_JS 自测取证
  // （WKWebView console 不进 stdout，async 管线的报错会被吞）
  var diag = { lastError: null, stage: "idle", attached: false };

  // ---- 两张遮罩的解析（viewer.ts 同款逻辑） ----
  // b01m 眼睛高光遮罩：任一 matcap 材质的 OverlayMaskSampler 槽位
  function resolveEyeShineMask(gltf) {
    var texIndex = null;
    gltf.scene.traverse(function (obj) {
      if (texIndex !== null) return;
      if (!obj.isMesh) return;
      var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (var i = 0; i < mats.length; i++) {
        var mat = mats[i];
        if (!mat || !isMatcapMaterial(mat)) continue;
        var idx = getDstsTextureIndex(mat, "OverlayMaskSampler");
        if (idx !== null) { texIndex = idx; return; }
      }
    });
    if (texIndex === null) return null;
    return gltf.parser.getDependency("texture", texIndex).then(function (tex) {
      tex.colorSpace = THREE.NoColorSpace;
      tex.needsUpdate = true;
      return tex;
    }).catch(function () { return null; });
  }

  // a01s spec atlas（BackBufferSampler 槽）：chr-cel 内发光 rim 的遮罩
  function resolveChrSpecMask(gltf) {
    var texIndex = null;
    gltf.scene.traverse(function (obj) {
      if (texIndex !== null) return;
      if (!obj.isMesh) return;
      var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (var i = 0; i < mats.length; i++) {
        var mat = mats[i];
        if (!mat || isMatcapMaterial(mat)) continue; // 只认 body，不认眼睛
        var idx = getDstsTextureIndex(mat, "BackBufferSampler");
        if (idx !== null) { texIndex = idx; return; }
      }
    });
    if (texIndex === null) return null;
    return gltf.parser.getDependency("texture", texIndex).then(function (tex) {
      tex.colorSpace = THREE.NoColorSpace;
      tex.needsUpdate = true;
      return tex;
    }).catch(function () { return null; });
  }

  // 上一模型的独占贴图资源（模型切换时释放）
  var ownedTextures = [];

  function disposeOwnedTextures() {
    ownedTextures.forEach(function (t) { if (t && t.dispose) t.dispose(); });
    ownedTextures = [];
  }

  // ---- 载入管线（顺序照抄 viewer.ts，全部在 setRoot 之前完成） ----
  function attach(gltf) {
    currentGltf = gltf;
    diag.stage = "attach-start";
    diag.lastError = null;
    // 模型切换：setRoot 内部会 dispose 旧模型材质；独占贴图这里释放
    disposeOwnedTextures();
    return Promise.resolve()
      .then(function () { diag.stage = "composers"; return applyTextureComposers(gltf.scene, gltf); })
      .catch(function (e) { console.warn("[dsts] textureComposers 失败", e); diag.lastError = "composers: " + (e && e.message || e); })
      .then(function () { diag.stage = "eyeOverlay"; return bakeEyeOverlay(gltf); })
      .catch(function (e) { console.warn("[dsts] bakeEyeOverlay 失败", e); diag.lastError = "eyeOverlay: " + (e && e.message || e); })
      .then(function () { diag.stage = "eyeShineMask"; return resolveEyeShineMask(gltf); })
      .then(function (tex) { deps.eyeShineMask = tex; ownedTextures.push(tex); })
      .then(function () { diag.stage = "chrSpecMask"; return resolveChrSpecMask(gltf); })
      .then(function (tex) { deps.chrSpecMask = tex; ownedTextures.push(tex); })
      .then(function () {
        diag.stage = "featureTextures";
        return resolveFeatureTextures(gltf, BODY_CEL_FEATURES);
      })
      .catch(function (e) { console.warn("[dsts] resolveFeatureTextures 失败", e); diag.lastError = "features: " + (e && e.message || e); })
      .then(function () {
        diag.stage = "envCube";
        return chrEnvFromGltf(gltf).catch(function (e) {
          console.warn("[dsts] chr_env 立方体贴图缺失，反射关闭", e);
          return null;
        });
      })
      .then(function (cube) { deps.envCube = cube; ownedTextures.push(cube); })
      .then(function () {
        diag.stage = "celClut";
        return celClutFromGltf(gltf).catch(function (e) {
          console.warn("[dsts] toon CLUT 缺失，ramp 关闭", e);
          return null;
        });
      })
      .then(function (clut) { deps.celClut = clut; })
      .then(function () {
        diag.stage = "stampUniformTracks";
        // 材质曲线动画的 extras 由 GLTFLoader 丢弃，从原始 json 补钉（必须在 setRoot 前）
        stampUniformTracks(gltf);
        diag.stage = "setRoot";
        // 快照前先把 HoloStage 的动态线框换装还原回原始材质（否则快照是 dynWireMat）
        if (beforeSnapshot) beforeSnapshot();
        // setRoot：快照原始材质 + 按 selectShader 分发换装游戏 shader
        manager.setRoot(gltf.scene);
        managerHasRoot = true;
        diag.stage = "done";
        diag.attached = true;
        // 分发取证：manager 当前模式 + glb 内被 effect 接管的材质数（resolvedEffect 非空）
        diag.managerMode = manager.getMode();
        var dispatched = 0, total = 0;
        gltf.scene.traverse(function (o) {
          if (!o.isMesh || !o.material) return;
          var mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach(function (m) {
            if (!m) return;
            total++;
            if (m.userData && m.userData.resolvedEffect) dispatched++;
          });
        });
        diag.dispatched = dispatched;
        diag.totalMats = total;
        // 诊断写进 document.title：HOLO_JS 延时取证用（WKWebView 不回传 Promise 结果）
        document.title = "[dsts]" + manager.getMode() + " " + dispatched + "/" + total + (diag.lastError ? " ERR:" + diag.lastError : "");
        if (onApplied) onApplied(gltf.scene);
        console.log("[dsts] 游戏 shader 管线已接管（chr-cel）");
      })
      .catch(function (e) {
        console.error("[dsts] attach 失败", e);
        diag.lastError = (diag.stage || "attach") + ": " + (e && e.message || e);
      });
  }

  // 渲染模式切换：chr-cel=游戏 shader；none=还原原始材质（线框/硬边用）
  function setMode(mode) {
    manager.setMode(mode);
  }

  // 游戏 shader 是否正在渲染（有 root 且 chr-cel）——HoloStage 氛围参数按此分档
  function active() {
    return manager.getMode() === "chr-cel" && diag.attached && managerHasRoot;
  }
  var managerHasRoot = false;

  // 每帧：推进纹理动画时钟 + fan-out lifecycle effect
  function tick(dt) {
    deps.fireClock.value += dt;
    manager.tick(dt);
  }

  // 灯组变化后重算 SH 环境（ChrCel 不读场景灯，只读 rig 均匀量）
  function relight() {
    deps.lightingRig = computeLightingRig(lights, { intensityOf: intensityOf });
  }

  function dispose() {
    manager.setRoot(null);
    manager.dispose();
    managerHasRoot = false;
    disposeOwnedTextures();
    currentGltf = null;
  }

  return { attach: attach, setMode: setMode, tick: tick, relight: relight, dispose: dispose, deps: deps, diag: diag, active: active };
}
