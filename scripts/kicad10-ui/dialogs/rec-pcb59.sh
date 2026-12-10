#!/bin/sh
# KiCad 10.0.8：佈線時別的網路的覆銅填充算不算障礙物（16-B4 在 CM5／jetson 上量到的問題）。obst zone 板（rules 版）：
# 通道 1 上 (95,91)–(99,95) 有一塊網路 GND 的 F.Cu 覆銅（已填滿）。A 從 S1.1 往右穿過它：
# Highlight collisions 時有沒有標綠、點擊放不放；Walk around 時繞不繞；游標停在覆銅裡時線頭停在哪裡；存檔後覆銅有沒有重新填。
# 執行方式：sh runrec.sh rec-pcb59.sh ["名稱 …"]
P=pcb59
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
# mode <選項…>：開 Interactive Router Settings，依序按下選項，OK（同 rec-pcb56）
mode() {
  menu "Route/Interactive Router Settings…"; dlg "$name-dlg" || return 0
  for c in "$@"; do press "$T" "$c"; done
  $M tree "$T" "/out/$P-$name-set.txt" >/dev/null 2>&1
  press "$T" OK
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
}

board rules obst zone
# Highlight collisions：穿過覆銅到 (100,93)（P1 的間距之前），點一下
run zhl "mode 'Highlight collisions'; start 92.5 93; glide 92.5 93 100 93; frame zhl-mid; click 100 93; frame zhl-click; key Escape; key Escape"
# Walk around（預設）：同樣穿過覆銅到 (100,93)
run zwalk 'start 92.5 93; glide 92.5 93 100 93; frame zwalk-mid; click 100 93; frame zwalk-click; key Escape; key Escape'
# Walk around：游標停在覆銅中間 (97,93)
run zin 'start 92.5 93; glide 92.5 93 97 93; frame zin-mid; click 97 93; frame zin-click; key Escape; key Escape'
echo finished
