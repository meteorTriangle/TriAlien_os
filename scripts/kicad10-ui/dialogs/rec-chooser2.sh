#!/bin/sh
# rec-chooser.sh 的補充：齒輪按鈕的選單（gear.md）、詳細資訊捲到底（截圖）。點單元展開箭頭在 GTK 的樹上沒有反應，單元列（Unit A…）照 KiCad 原始碼。執行方式同 rec-chooser.sh。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 1
xdotool mousemove 700 450 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
xdotool mousemove 700 450 key a; sleep 12
xdotool type --delay 80 "LM358"; sleep 4
# 第一個結果（LM358）已選取：點展開箭頭，再點第一個單元列
xdotool mousemove 296 241 click 1; sleep 2
grab_dialog chooser-unit
xdotool mousemove 400 266 click 1; sleep 2
grab_dialog chooser-unit2
# 詳細資訊捲到底
xdotool mousemove 480 700 click 4 click 5 click 5 click 5 click 5 click 5; sleep 1
import -window root /out/chooser-details.png
# 齒輪
xdotool mousemove 683 161 click 1; sleep 1.5
$M popup "Choose Symbol" /out/gear.md '在 Choose Symbol 對話框按搜尋欄右邊的齒輪按鈕時的選單。'
import -window root /out/gear.png
xdotool key Escape; sleep 1
xdotool key Escape; sleep 1.5
