#!/bin/sh
# KiCad 10.0.8：推擠的細節（16-I2）。routedemo `shove`（見 rec-pcb69.sh）；`via=<y>` 把過孔 V 移到 (102,y)、`noq` 不放 Q。
# sv100、sv105：沒有網路的線頭沿 y=95 佈到 100／105 就固定（rec-pcb69 svia 的 Q 在 x=100 凹下去的來源）；
# vp7、vp65、vp5：沒有 Q 時過孔在 94.7／94.65／94.5 被 y=95 的線頭推多少；s975：沿 y=96.5 佈到 97.5 就固定（第一步推擠）。
# 執行方式：sh runrec.sh rec-pcb70.sh ["名稱 …"]
P=pcb70
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
mode() {
  menu "Route/Interactive Router Settings…"; dlg "$name-dlg" || return 0
  for c in "$@"; do press "$T" "$c"; done
  press "$T" OK
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
}

board shove
run sv100 "mode Shove; start 93 95; glide 93 95 100 95; frame sv100-mid; click 100 95; key Escape; key Escape"
run sv105 "mode Shove; start 93 95; glide 93 95 105 95; frame sv105-mid; click 105 95; key Escape; key Escape"
run s975 "mode Shove; start 92.5 96.5; glide 92.5 96.5 97.5 96.5; frame s975-mid; click 97.5 96.5; key Escape; key Escape"
board shove noq via=94.7
run vp7 "mode Shove; start 96 95; glide 96 95 108 95; click 108 95; key Escape; key Escape"
board shove noq via=94.65
run vp65 "mode Shove; start 96 95; glide 96 95 108 95; click 108 95; key Escape; key Escape"
board shove noq via=94.5
run vp5 "mode Shove; start 96 95; glide 96 95 108 95; click 108 95; key Escape; key Escape"
echo finished
