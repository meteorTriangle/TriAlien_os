#!/bin/sh
# KiCad 10.0.8：Highlight collisions 模式（16-A1）。obst 板（rules 版：P1 是 Power，間距 0.3）。
# 每個實驗先在 Interactive Router Settings 選模式（pcbnew 用 kill -9 結束，設定不一定會留下，所以每次都設）：
# 穿過別的網路的焊盤（P1）、走線（Y）、只進到間距內、Allow DRC violations 時點下去、Free angle mode 的斜線。
# 截圖看碰撞的標示顏色、訊息面板的 Min Clearance；存檔看點擊有沒有被接受。
# 執行方式：sh runrec.sh rec-pcb56.sh ["名稱 …"]
P=pcb56
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
# mode <選項…>：開 Interactive Router Settings，依序按下選項（單選鈕、勾選框），讀出設定後的樹，OK
mode() {
  menu "Route/Interactive Router Settings…"; dlg "$name-dlg" || return 0
  for c in "$@"; do press "$T" "$c"; done
  $M tree "$T" "/out/$P-$name-set.txt" >/dev/null 2>&1
  press "$T" OK
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
}

board rules obst
# 焊盤：A 網路從 S1.1 穿過 P1（X1，Power）到 (103.5,93)，點一下
run hlpad "mode 'Highlight collisions'; start 92.5 93; glide 92.5 93 103.5 93; frame hlpad-mid; click 103.5 93; frame hlpad-click; glide 103.5 93 106 93; frame hlpad-after; key Escape; key Escape"
# 走線：C 網路從 S3.1 穿過 Y 網路的走線（x=100），點一下，再往 Z 的過孔 (106,108) 靠
run hltrk "mode 'Highlight collisions'; start 92.5 108; glide 92.5 108 101.5 108; frame hltrk-mid; click 101.5 108; frame hltrk-click; glide 101.5 108 105 108; frame hltrk-via; key Escape; key Escape"
# 只進到間距內（沒有重疊）：B 網路往 U2 的焊盤（x 101.75 起）靠到 101.5，線頭邊緣離焊盤 0.15 < 0.2
run hlnear "mode 'Highlight collisions'; start 92.5 102; glide 92.5 102 101 102; frame hlnear-ok; glide 101 102 101.5 102; frame hlnear-in; click 101.5 102; frame hlnear-click; key Escape; key Escape"
# Allow DRC violations：同 hlpad，點下去之後再往右
run hlallow "mode 'Highlight collisions' 'Allow DRC violations'; start 92.5 93; glide 92.5 93 103.5 93; frame hlallow-mid; click 103.5 93; frame hlallow-click; glide 103.5 93 106 94.5; frame hlallow-after; key Escape; key Escape"
# Free angle mode：A 網路從 S1.1 斜向 (97,91.5)、點一下、再到 (99.5,94)
run hlfree "mode 'Highlight collisions' 'Free angle mode'; start 92.5 93; glide 92.5 93 97 91.5; frame hlfree-mid; click 97 91.5; glide 97 91.5 99.5 94; frame hlfree-2; click 99.5 94; key Escape; key Escape"
echo finished
