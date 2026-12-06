#!/bin/sh
# KiCad 10.0.8 偏好設定的 Field Name Templates、Maintenance、Data Sources、SpaceMouse、Version Control 頁（D12A-70）。
# 頁面樹座標（畫面座標，Common 頁錄製時的截圖）：SpaceMouse y=74、Version Control y=116、Field Name Templates y=284、Data Sources y=305、Maintenance y=494。
. /t/common.sh
open_sch symbol
xdotool key ctrl+comma; sleep 4
w=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3
page() { xdotool mousemove 110 "$2" click 1; sleep 3; $M tree Preferences "/out/$1.txt" >/dev/null 2>&1; import -window root "/out/$1.png"; }
page p6-spacemouse 74
page p6-vcs 116
page p6-fields 284
python3 /t/combos.py Preferences 2>&1 | grep COMBO > /out/p6-fields-choices.txt
page p6-datasources 305
page p6-maintenance 494
