#!/bin/sh
# KiCad 10.0.8 原理圖的 Edit → Paste Special…（先全選並複製）。控制項樹與截圖到 /out/paste-special.*。
# 執行方式同 rec-sch.sh，腳本換成 /t/rec-paste.sh。複製到 web/packages/kicad-ui/kicad10/dialogs/paste/。
. /t/common.sh
open_sch symbol
select_all
xdotool key ctrl+c; sleep 1
xdotool key Escape; sleep 1
$M open "symbol — Schematic Editor" "Edit/Paste Special…" || $M open "symbol — Schematic Editor" "Edit/Paste Special..."; sleep 4
grab_dialog paste-special
python3 /t/combos.py "$T" 2>&1 | grep COMBO > /out/paste-special-choices.txt
