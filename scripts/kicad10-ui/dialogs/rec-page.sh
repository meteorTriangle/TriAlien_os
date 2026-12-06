#!/bin/sh
# KiCad 10.0.8 原理圖的 File → Page Settings 與 File → Schematic Setup 的 Text Variables 頁。控制項樹寫到
# /out/<名稱>.txt 並截圖。執行方式同 rec-sch.sh，腳本換成 /t/rec-page.sh。複製到 web/packages/kicad-ui/kicad10/dialogs/page/。
. /t/common.sh
open_sch symbol
$M open "symbol — Schematic Editor" "File/Page Settings…" || $M open "symbol — Schematic Editor" "File/Page Settings..."; sleep 4
grab_dialog page-settings
python3 /t/combos.py "$T" 2>&1 | grep COMBO > /out/page-choices.txt
xdotool key Escape; sleep 2
$M open "symbol — Schematic Editor" "File/Schematic Setup…" || $M open "symbol — Schematic Editor" "File/Schematic Setup..."; sleep 5
grab_dialog setup
