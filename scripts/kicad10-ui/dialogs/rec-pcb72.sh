#!/bin/sh
# KiCad 10.0.8：差分對的細節（16-J2）。routedemo `rules diff`（見 rec-pcb71.sh）。
# 繞過 P8 的形狀：終點更遠／剛過、從右往左、偏上；Shove 模式；Select Differential Pair Dimensions › Use Custom Values…。
# 執行方式：sh runrec.sh rec-pcb72.sh ["名稱 …"]
P=pcb72
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
dp() { move "$1" "$2"; xdotool key 6; sleep 1.2; }
mode() {
  menu "Route/Interactive Router Settings…"; dlg "$name-dlg" || return 0
  for c in "$@"; do press "$T" "$c"; done
  press "$T" OK
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
}

board rules diff
run wo108 "dp 92.5 103; glide 92.5 103 108 103.5; frame wo108-mid; click 108 103.5; key Escape; key Escape"
run wo104 "dp 92.5 103; glide 92.5 103 104.5 103.5; frame wo104-mid; click 104.5 103.5; key Escape; key Escape"
run worev "dp 112.5 103; glide 112.5 103 99 103.5; frame worev-mid; click 99 103.5; key Escape; key Escape"
run woup "dp 92.5 103; glide 92.5 103 106 102.5; frame woup-mid; click 106 102.5; key Escape; key Escape"
run wofin "dp 92.5 103; glide 92.5 103 112.5 103.5; frame wofin-mid; click 112.5 103.5; key Escape; key Escape"
run wshove "mode Shove; dp 92.5 103; glide 92.5 103 106 103.5; frame wshove-mid; click 106 103.5; key Escape; key Escape"
# 自訂差分對尺寸（佈線中右鍵）
run dcust "dp 92.5 96; glide 92.5 96 100 96.5; ctxdo dcust 'Select Differential Pair Dimensions > Use Custom Values…'; dlg dcust-dlg; key Escape; frame dcust-after; key Escape; key Escape"
echo finished
