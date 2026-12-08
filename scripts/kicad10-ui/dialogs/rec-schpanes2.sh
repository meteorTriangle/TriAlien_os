#!/bin/sh
# KiCad 10.0.8 原理圖編輯器開啟有階層的範例（complex_hierarchy）時的主視窗：左側面板（Schematic Hierarchy 的列名、
# 目前圖紙的標示）、全選後的 Properties、在階層裡雙擊子圖紙之後的畫面。WebOS 原理圖編輯器的使用體驗照這裡核對。
# 執行方式同 rec-schpanes.sh（/corpus 掛載 ~/kicad-corpus）。
. /t/common.sh
rm -rf /tmp/ch && cp -r /corpus/demos/complex_hierarchy /tmp/ch
T='complex_hierarchy — Schematic Editor'
snap() { $M tree "$T" "/out/schpanes2-$1.txt" >/dev/null 2>&1; import -window root "/out/schpanes2-$1.png"; }
eeschema /tmp/ch/complex_hierarchy.kicad_sch >/dev/null 2>&1 &
PID=$!
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- "$T" && break; sleep 1; done
sleep 4; setup_wizard; sleep 1
W=$(xdotool search --name "$T" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 2
xdotool windowactivate --sync "$W"; sleep 1
xdotool mousemove 1300 820 click 1; sleep 0.5
xdotool key Escape; sleep 1
snap 0
xdotool key ctrl+a; sleep 1.5
snap sel
xdotool key Escape; sleep 0.5
# 階層面板第二列（第一個子圖紙）雙擊
xdotool mousemove 110 449 click --repeat 2 --delay 120 1; sleep 2.5
snap child
xdotool mousemove 1300 820 click 1; sleep 0.5
xdotool key alt+BackSpace; sleep 2
snap back
close_all
echo finished >&2
