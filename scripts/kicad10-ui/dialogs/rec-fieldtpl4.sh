#!/bin/sh
# 欄位名稱範本是否在「放置新符號」時就加進去：設定範本後用 Add Symbol 放一顆 Device:R，存檔看欄位。輸出 /out/ft4-*
. /t/common.sh
open_sch symbol
prefs() { xdotool key ctrl+comma; sleep 4; w=$(xdotool search --name "^Preferences$" | head -1); xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3; xdotool mousemove 110 284 click 1; sleep 3; }
prefs
xdotool mousemove 238 817 click 1; sleep 1; xdotool type "MyField"; xdotool key Return; sleep 1
xdotool mousemove 1285 86 click 1; sleep 1
xdotool mousemove 238 817 click 1; sleep 1; xdotool type "Hidden2"; xdotool key Return; sleep 1
xdotool mousemove 1321 857 click 1; sleep 3
xdotool mousemove 1100 700; sleep 0.5; xdotool key a; sleep 5
$M list > /out/ft4-windows.txt 2>&1
import -window root /out/ft4-1-chooser.png
T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v '^$' | head -1)
[ -n "$T" ] && $M tree "$T" /out/ft4-1-chooser.txt >/dev/null 2>&1
xdotool type --delay 100 "Device:R"; sleep 3
import -window root /out/ft4-2-filtered.png
xdotool mousemove 330 230 click 1; sleep 1.5; import -window root /out/ft4-2b-selected.png; xdotool mousemove 1080 784 click 1; sleep 3
import -window root /out/ft4-3-after-choose.png
$M list > /out/ft4-3-windows.txt 2>&1
xdotool mousemove 1000 300; sleep 1; xdotool click 1; sleep 2
xdotool key Escape; sleep 1
xdotool key ctrl+s; sleep 2
cp /tmp/ctxdemo/symbol/symbol.kicad_sch /out/ft4-placed.sch
import -window root /out/ft4-4-placed.png
echo done
