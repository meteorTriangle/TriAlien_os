#!/bin/sh
# KiCad 10.0.8 的 Preferences → Manage Symbol Libraries… 與 Manage Footprint Libraries…（控制項樹與截圖）。
# 執行方式同 rec-sch.sh，腳本換成 /t/rec-libtable.sh。複製到 web/packages/kicad-ui/kicad10/dialogs/libtable/。
. /t/common.sh
open_sch symbol
$M open "symbol — Schematic Editor" "Preferences/Manage Symbol Libraries…" || $M open "symbol — Schematic Editor" "Preferences/Manage Symbol Libraries..."; sleep 4
grab_dialog sym-lib-table
xdotool key Escape; sleep 2
$M open "symbol — Schematic Editor" "Preferences/Manage Footprint Libraries…" || $M open "symbol — Schematic Editor" "Preferences/Manage Footprint Libraries..."; sleep 4
grab_dialog fp-lib-table
