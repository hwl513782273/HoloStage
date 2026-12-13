#!/bin/bash
# HoloStage web 层打包 —— 1.3.5.20c 起委托给 build_web.mjs（esbuild JS API）：
# dsts 游戏 shader 管线需要 ?raw GLSL 插件 + @shaders 路径别名，CLI 版不支持。
set -e
cd "$(dirname "$0")"
NODE="${NODE_BIN:-$(command -v node)}"
exec "$NODE" build_web.mjs
