#!/bin/sh
# KiCad 10.0.8 原理圖的 File → Schematic Setup…：點左側樹的項目，各頁的控制項樹與截圖到 /out/setup-*.*。
# 螢幕座標＝截圖座標（座標取自整個畫面的截圖，不需要偏移）。
# 執行方式同 rec-sch.sh，腳本換成 /t/rec-setup.sh。複製到 web/packages/kicad-ui/kicad10/dialogs/setup/。
. /t/common.sh
open_sch symbol
$M open "symbol — Schematic Editor" "File/Schematic Setup…" || $M open "symbol — Schematic Editor" "File/Schematic Setup..."; sleep 5
pick() { xdotool mousemove "$1" $2 click 1; sleep 2; grab_dialog "setup-$3"; }
pick 323 273 formatting
pick 340 482 text-variables
pick 326 440 net-classes
pick 354 461 bus-aliases
pick 339 524 embedded-files
