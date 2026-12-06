#!/bin/sh
# KiCad 10.0.8 偏好設定 Maintenance 頁四個按鈕按下後的畫面（D12A-70）。
. /t/common.sh
open_sch symbol
xdotool key ctrl+comma; sleep 4
w=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3
xdotool mousemove 110 494 click 1; sleep 3
for b in "clear 393 100" "dontshow 393 154" "dialogs 393 198" "all 393 242"; do
  set -- $b
  xdotool mousemove "$2" "$3" click 1; sleep 2.5
  import -window root "/out/p7-$1.png"
  $M list > "/out/p7-$1-windows.txt" 2>&1
  sleep 0.5
done
