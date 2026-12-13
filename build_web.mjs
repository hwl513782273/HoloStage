// HoloStage web 层打包（esbuild JS API 版）
// 1.3.5.20c: 从 CLI 换成 JS API —— 需要自定义插件支持 dsts 游戏 shader 管线的
// `import x from './x.glsl?raw'`（Vite 的 ?raw 后缀，esbuild CLI 不认）；
// 同时用 --alias 等价的 alias 选项解析 @shaders/*（dsts-viewer 的路径别名）。
// 其余行为与原 CLI 版一致：tinyusdz 胶水 / 主程序 / 导出查看器 三份 IIFE。
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const NODE_WORKSPACE = process.env.WORKSPACE_NM
  || "/Users/banqiu/.workbuddy/binaries/node/workspace/node_modules";
// 用 createRequire 定位 esbuild 包（本目录向上找不到它，它在 workspace node_modules）
const requireFromWorkspace = createRequire(path.join(NODE_WORKSPACE, "esbuild", "package.json"));
const esbuild = requireFromWorkspace("esbuild");

// fileURLToPath 解码中文路径（URL.pathname 会保留 %20 编码，esbuild 解析不了）
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, "web/src");
const LIB = path.join(ROOT, "web/lib");

// ?raw 插件：把 <file>.glsl?raw 解析成文本导出（等价 Vite 的 ?raw）。
// 注意 @shaders/* 前缀的 ?raw 也要手动映射（esbuild 的 alias 不作用于插件自解析的路径）
const SHADERS_DIR = path.join(SRC, "dsts");
const rawPlugin = {
  name: "glsl-raw",
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, (args) => {
      const base = args.path.replace(/\?raw$/, "");
      let abs;
      if (base.startsWith("@shaders/")) {
        abs = path.join(SHADERS_DIR, base.slice("@shaders/".length));
      } else if (path.isAbsolute(base)) {
        abs = base;
      } else {
        abs = path.resolve(path.dirname(args.importer), base);
      }
      return { path: abs, namespace: "raw" };
    });
    build.onLoad({ filter: /.*/, namespace: "raw" }, (args) => ({
      contents: fs.readFileSync(args.path, "utf8"),
      loader: "text",
    }));
  },
};

const common = {
  bundle: true,
  format: "iife",
  target: "es2020",
  minify: true,
  plugins: [rawPlugin],
  alias: {
    "@shaders": path.join(SRC, "dsts"),
    "tinyusdz-glue": path.join(SRC, "tinyusdz-glue.js"),
  },
  logLevel: "info",
};

async function main() {
  // tinyusdz 软链由旧 CLI 版建好（web/src/node_modules -> workspace node_modules），
  // 沙箱内 symlinkSync 会被拦（EIO），这里只做存在性提醒
  const lnk = path.join(SRC, "node_modules");
  if (!fs.existsSync(lnk)) {
    console.warn("⚠️ web/src/node_modules 软链缺失，tinyusdz 打包可能失败");
  }

  console.log("==> 打包 tinyusdz 胶水（独立，失败不影响主程序）");
  await esbuild.build({
    ...common,
    entryPoints: [path.join(SRC, "tinyusdz-glue-entry.js")],
    outfile: path.join(LIB, "tinyusdz-glue.js"),
  }).catch((e) => console.error("tinyusdz-glue 失败（忽略）:", e.message));

  console.log("==> 打包主程序（three 0.186 + loaders + dsts 游戏 shader 管线）");
  await esbuild.build({
    ...common,
    entryPoints: [path.join(SRC, "app.module.js")],
    outfile: path.join(LIB, "bundle.js"),
  });

  console.log("==> 打包导出网页查看器");
  await esbuild.build({
    ...common,
    entryPoints: [path.join(SRC, "viewer.module.js")],
    outfile: path.join(LIB, "viewer.js"),
  });

  console.log("==> 拷贝 tinyusdz.wasm");
  fs.copyFileSync(
    path.join(NODE_WORKSPACE, "tinyusdz/tinyusdz.wasm"),
    path.join(LIB, "tinyusdz.wasm"),
  );
  console.log("==> 完成");
}

main().catch((e) => { console.error(e); process.exit(1); });
