#!/bin/sh
# KiCad 10.0.8 偏好設定 Maintenance 頁：Reset "Don't Show Again" Dialogs 與 Reset All Program Settings to Defaults（D12A-70）。
# 每個按鈕各開一次偏好設定（按下按鈕後頁面頂端會多一條訊息列，把按鈕往下推）。
. /t/common.sh
open_sch symbol
prefs() { xdotool key ctrl+comma; sleep 4; w=$(xdotool search --name "^Preferences$" | head -1); xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3; xdotool mousemove 110 494 click 1; sleep 3; }
prefs; xdotool mousemove 393 154 click 1; sleep 2.5; import -window root /out/p8-dontshow.png; $M list > /out/p8-dontshow-windows.txt 2>&1
xdotool key Escape; sleep 2
prefs; xdotool mousemove 393 242 click 1; sleep 3; import -window root /out/p8-all.png; $M list > /out/p8-all-windows.txt 2>&1
for t in $($M list | sed -n 's/^frame | //p' | grep -v "Schematic Editor" | tr ' ' '_'); do echo "WINDOW $t"; done
