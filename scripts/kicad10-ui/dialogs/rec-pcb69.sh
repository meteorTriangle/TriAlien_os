#!/bin/sh
# KiCad 10.0.8：推擠（Shove，16-I1／I2）。routedemo `shove`（見 routedemo.py 的 board_shove）：A1 (92.5,96.5) → A2 (112.5,96.5)
# 網路 A；下面 U 形的匯流排 P1／P2／P3（水平段 y=96.6、97.0、97.4，兩頭往下到 y=100、懸空）；網路 V 的過孔 (102,94.6)；
# 網路 X 的焊盤 (102,93.2)（1.0×0.6）；網路 Q 的懸空走線 (99,95.5)-(106,95.5)。`shove stop` 在匯流排下面加網路 Y 的焊盤 (102,98.1)。
# 每個實驗先在 Interactive Router Settings 選 Shove（加上要切換的勾選框）。
# 執行方式：sh runrec.sh rec-pcb69.sh ["名稱 …"]
P=pcb69
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
mode() {
  menu "Route/Interactive Router Settings…"; dlg "$name-dlg" || return 0
  for c in "$@"; do press "$T" "$c"; done
  $M tree "$T" "/out/$P-$name-set.txt" >/dev/null 2>&1
  press "$T" OK
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
}

board shove
# 沿 y=96.5 佈 A：連續推三條（到 A2 完成）、佈到一半固定
run sw0 "mode Shove; start 92.5 96.5; glide 92.5 96.5 112.5 96.5; frame sw0-mid; click 112.5 96.5; key Escape"
run swmid "mode Shove; start 92.5 96.5; glide 92.5 96.5 104 96.5; frame swmid-mid; click 104 96.5; key Escape; key Escape"
# 推過孔（沿 y=95 從空白處佈）；關掉 Shove vias
run svia "mode Shove; start 93 95; glide 93 95 112 95; frame svia-mid; click 112 95; key Escape; key Escape"
run sviaoff "mode Shove 'Shove vias'; start 93 95; glide 93 95 112 95; frame sviaoff-mid; click 112 95; key Escape; key Escape"
# 碰到焊盤（推不動）；Jump over obstacles
run spad "mode Shove; start 93 93.5; glide 93 93.5 112 93.5; frame spad-mid; click 112 93.5; key Escape; key Escape"
run spadjump "mode Shove 'Jump over obstacles'; start 93 93.5; glide 93 93.5 112 93.5; frame spadjump-mid; click 112 93.5; key Escape; key Escape"
# 游標拉回來：推開的線回彈
run sback "mode Shove; start 92.5 96.5; glide 92.5 96.5 104 96.5; frame sback-mid; glide 104 96.5 96 96.5; frame sback-mid2; click 96 96.5; key Escape; key Escape"
# 拖曳時推擠：D 把 Q 往下拖 1 mm
run sdrag "mode Shove; move 102.5 95.5; key d; glide 102.5 95.5 102.5 96.5; frame sdrag-mid; click 102.5 96.5; key Escape"
board shove stop
# 匯流排推到焊盤 Y 停住
run sstop "mode Shove; start 92.5 96.5; glide 92.5 96.5 112.5 96.5; frame sstop-mid; click 112.5 96.5; key Escape; key Escape"
echo finished
