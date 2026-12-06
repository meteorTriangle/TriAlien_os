#!/bin/sh
# KiCad 10.0.8 偏好設定的 Toolbars 頁（勾選 Customize toolbars 之後）：各下拉選單的選項、Insert Separator 的選單、
# 勾選後的截圖與控制項樹，以及拖動／加入一個動作後的 Left 工具列內容（D12A-60）。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 1
xdotool mousemove 1300 820 click 1; sleep 0.5
xdotool key ctrl+comma; sleep 4
w=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3
eval "$(xdotool getwindowgeometry --shell "$w")"
xdotool mousemove $((X + 98)) $((Y + 223)) click 1; sleep 3
xdotool mousemove 248 40 click 1; sleep 2
$M tree Preferences /out/sch-toolbars-on.txt >/dev/null 2>&1; import -window root /out/sch-toolbars-on.png
python3 /t/combos.py Preferences 2>&1 | grep COMBO > /out/toolbars-choices.txt
# Insert Separator 下拉
xdotool mousemove 290 808 click 1; sleep 1.5; import -window root /out/toolbars-sep.png; xdotool key Escape; sleep 1
