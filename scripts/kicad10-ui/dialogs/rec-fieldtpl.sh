#!/bin/sh
# 偏好設定 › Schematic Editor › Field Name Templates 的操作：新增列、輸入名稱、Visible／URL 欄、上移下移刪除。輸出 /out/ft-*.png（只截格子區域）
. /t/common.sh
open_sch symbol
xdotool key ctrl+comma; sleep 4
w=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3
xdotool mousemove 110 284 click 1; sleep 3
shot() { import -window root -crop 1160x200+226+20 +repage /out/ft-$1.png; }
shot 0-empty
xdotool mousemove 238 817 click 1; sleep 1.5; shot 1-add
xdotool type "MyField"; sleep 0.5; shot 2-typed
xdotool key Return; sleep 1; shot 3-enter
xdotool mousemove 1285 86 click 1; sleep 1; shot 4-visible-click
xdotool mousemove 1336 86 click 1; sleep 1; shot 5-url-click
xdotool mousemove 238 817 click 1; sleep 1; xdotool type "Second"; xdotool key Return; sleep 1; shot 6-second
xdotool mousemove 296 817 click 1; sleep 1; shot 7-down
xdotool mousemove 267 817 click 1; sleep 1; shot 8-up
xdotool mousemove 100 86 click 1; sleep 1; shot 9-select-row
xdotool mousemove 345 817 click 1; sleep 1; shot 10-delete
echo done
