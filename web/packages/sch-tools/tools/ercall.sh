#!/usr/bin/env bash
# 對語料中的 12 個專案跑 ercdiff（oracle 輸出已快取在 node_modules/.cache/sch-work/<專案>/erc-oracle.json）。
cd "$(dirname "$0")/.."
W=../../node_modules/.cache/sch-work
for p in complex_hierarchy/complex_hierarchy ecc83-pp/ecc83-pp interf_u/interf_u kit-dev-coldfire-xilinx_5213/kit-dev-coldfire-xilinx_5213 multichannel_mixer/multichannel_mixer One-Air-Max/One-Air-Max pic_programmer/pic_programmer StickHub/StickHub tinytapeout-demo/tinytapeout-demo video/video CM5_MINIMA_3/CM5_MINIMA_3 mainsheet/mainsheet; do
  node --experimental-transform-types --no-warnings --import ./tools/register.mjs tools/ercdiff.mjs "$W/${PREFIX}$(dirname "$p")" "$(basename "$p").kicad_sch" "${@}" 2>&1 | cut -c1-${WIDTH:-220}
done
