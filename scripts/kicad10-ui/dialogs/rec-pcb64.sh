#!/bin/sh
# KiCad 10.0.8：從選取開始佈線、從另一端、嘗試完成（16-F1）。
# closeup 板（routedemo.py，兩層，沒有走線）：U1 SMD 焊盤 (93,94)／(93,96)／(93,98)／(93,100)，J1 通孔 (110,94)／(110,100)／(110,103)，
# B1 B 面 SMD (106,107)；N1＝U1.1–J1.1、N2＝U1.2–J1.2、N3＝U1.3–B1.1（要換層）、N4＝U1.4–J1.3。U1 本體（焊盤之間）在 (93,95)。
# obst 板（rules）：通道 1 S1 (92.5,93) → T1 (112.5,93) 中間 P1；通道 2 被一排焊盤擋死；通道 3 有 Y 的走線與 Z 的過孔。
# Shift+X／Shift+E 選焊盤、封裝、點飛線、什麼都沒選；佈線中 Ctrl+E、F；選取後 Shift+F。mpos 記下游標位置（看有沒有跳到焊盤）。
# 執行方式：sh runrec.sh rec-pcb64.sh ["名稱 …"]
P=pcb64
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
mpos() { echo "$1 $(xdotool getmouselocation)" >> "/out/$P-$name.mouse"; }

board
# Shift+X：選焊盤 U1.1；封裝 U1（Esc 一次跳到下一個焊盤？）；封裝 U1 之後連按 F；點飛線中間；什麼都沒選
run rspad "click 93 94; frame rspad-sel; key shift+x; mpos 0; frame rspad-0; glide 93 94 100 94; click 100 94; glide 100 94 110 94; dclick 110 94; mpos 1; frame rspad-1; key Escape; frame rspad-2; key Escape"
run rsfp "click 93 95; frame rsfp-sel; key shift+x; mpos 0; frame rsfp-0; key Escape; mpos 1; frame rsfp-1; key Escape; mpos 2; frame rsfp-2; key Escape; mpos 3; frame rsfp-3; key Escape; frame rsfp-4; key Escape"
run rsfpf "click 93 95; key shift+x; key f; mpos 1; frame rsfpf-1; key f; mpos 2; frame rsfpf-2; key f; mpos 3; frame rsfpf-3; key f; frame rsfpf-4; key Escape; key Escape"
run rsrat "click 101.5 94; frame rsrat-sel; key shift+x; mpos 0; frame rsrat-0; key Escape; key Escape"
run rsnone "move 93 94; key shift+x; mpos 0; frame rsnone-0; key Escape; key Escape"
# Shift+E：選焊盤 U1.1（從 J1.1 出發？）、封裝 U1
run rsend "click 93 94; key shift+e; mpos 0; frame rsend-0; glide 110 94 103 94; click 103 94; glide 103 94 93 94; dclick 93 94; frame rsend-1; key Escape"
run rsendfp "click 93 95; key shift+e; mpos 0; frame rsendfp-0; key Escape; mpos 1; frame rsendfp-1; key Escape; key Escape; key Escape; key Escape"
# 佈線中 Ctrl+E（Route From Other End）：放了一段之後；剛開始還沒放
run ctrle "start 93 94; glide 93 94 100 94; click 100 94; glide 100 94 102 95; key ctrl+e; mpos 0; frame ctrle-0; glide 110 94 101 94; frame ctrle-1; dclick 100 94; frame ctrle-2; key Escape"
run ctrle0 "start 93 94; glide 93 94 97 94; key ctrl+e; mpos 0; frame ctrle0-0; key Escape; key Escape"
# 佈線中 F（Attempt Finish）：直線、斜線、要換層、放過一段之後、剛開始沒動
run fin "start 93 94; glide 93 94 97 94; key f; mpos 0; frame fin-0; key Escape; key Escape"
run fin2 "start 93 96; glide 93 96 97 96; key f; frame fin2-0; key Escape; key Escape"
run fin3 "start 93 98; glide 93 98 97 98; key f; frame fin3-0; key Escape; key Escape"
run finmid "start 93 100; glide 93 100 98 100; click 98 100; glide 98 100 100 102; key f; frame finmid-0; key Escape; key Escape"
run fin0 "start 93 94; key f; frame fin0-0; key Escape; key Escape"
# Shift+F（Attempt Finish Selected (Autoroute)）：焊盤、封裝
run sfpad "click 93 94; key shift+f; frame sfpad-0; key Escape"
run sffp "click 93 95; key shift+f; frame sffp-0; key Escape"

board rules obst
# 有障礙物時的 F：通道 1 繞過 P1、通道 2 過不去、通道 3；全選之後 Shift+F
run fino "start 92.5 93; glide 92.5 93 96 93; key f; frame fino-0; key Escape; key Escape"
run finx "start 92.5 102; glide 92.5 102 96 102; key f; frame finx-0; key Escape; key Escape"
run finc "start 92.5 108; glide 92.5 108 96 108; key f; frame finc-0; key Escape; key Escape"
run sfall "key ctrl+a; frame sfall-sel; key shift+f; frame sfall-0; key Escape"
echo finished
