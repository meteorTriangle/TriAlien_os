#!/bin/sh
# KiCad 10.0.8 偏好設定：Schematic Editor 的 Editing Options，以及 Display Options／Colors 頁各下拉選單的選項（D12A-60）。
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
pg() { xdotool mousemove $((X + 98)) $((Y + $1)) click 1; sleep 3; }
pg 181; $M tree Preferences /out/sch-editing.txt >/dev/null 2>&1; import -window root /out/sch-editing.png
python3 /t/combos.py Preferences 2>&1 | grep COMBO > /out/sch-editing-choices.txt
pg 139; python3 /t/combos.py Preferences 2>&1 | grep COMBO > /out/sch-display-choices.txt
pg 202; python3 /t/combos.py Preferences 2>&1 | grep COMBO > /out/sch-colors-choices.txt
