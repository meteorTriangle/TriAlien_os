#!/bin/sh
# KiCad 10.0.8 原理圖的 Choose Symbol（A）與 Choose Power Symbol（P）對話框（D12A-46）：剛開啟、輸入篩選、選取單一單元與
# 多單元符號、放置一個後再開（Recently Used），控制項樹寫到 /out/<名稱>.txt 並截圖。示範專案 properties/demo（專案庫 demo
# ＋全域的官方庫）。複製到 web/packages/kicad-ui/kicad10/dialogs/chooser/。執行方式同 rec-sch.sh，腳本換成 /t/rec-chooser.sh。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 1
xdotool mousemove 700 450 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
filter() { xdotool key ctrl+a; xdotool type --delay 80 "$1"; sleep 4; }
# A：剛開啟（載入全部官方庫）
xdotool mousemove 700 450 key a; sleep 12
grab_dialog chooser-open
filter "resistor"
grab_dialog chooser-filter
xdotool key Down; sleep 2
grab_dialog chooser-selected
filter "LM358"
xdotool key Down; sleep 2
grab_dialog chooser-multiunit
# 放置：Enter 選定 → 點畫布放下 → Esc 結束工具
xdotool key Return; sleep 2
xdotool mousemove 600 400 click 1; sleep 2
xdotool key Escape; sleep 1; xdotool key Escape; sleep 1
xdotool mousemove 700 450 key a; sleep 8
grab_dialog chooser-recent
xdotool key Escape; sleep 1.5
# P：Choose Power Symbol
xdotool mousemove 700 450 key p; sleep 6
grab_dialog power-open
filter "GND"
xdotool key Down; sleep 2
grab_dialog power-selected
xdotool key Escape; sleep 1.5
