#!/bin/sh
# KiCad 10.0.8：Walk around 的邊界情況（16-B2）。obst 板（rules 版）。
# 游標拉回、離中心線一點點時選哪一邊、靠近板框、走不過去的死路（U2 焊盤之間 0.37 的間隙）、
# 先穿進障礙物再出來（歷史會不會留在路徑上，15-I 的 x2t 是這種）。
# 執行方式：sh runrec.sh rec-pcb58.sh ["名稱 …"]
P=pcb58
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }

board rules obst
# 拉回：繞過 P1 之後游標退回 P1 前面
run wback 'start 92.5 93; glide 92.5 93 106 93; frame wback-out; glide 106 93 99 93; frame wback-back; click 99 93; key Escape; key Escape'
# 偏一點：終點在中心線下方 0.5、上方 0.5
run woffd 'start 92.5 93; glide 92.5 93 106 93.5; frame woffd-mid; click 106 93.5; key Escape; key Escape'
run woffu 'start 92.5 93; glide 92.5 93 106 92.5; frame woffu-mid; click 106 92.5; key Escape; key Escape'
# 板框（y=90，間距 0.5）：往上拉出板外、沿著板框斜過去
run wedge 'start 92.5 93; glide 92.5 93 92.5 89; frame wedge-out; click 92.5 89; key Escape; key Escape'
run wedge2 'start 92.5 93; glide 92.5 93 97 90; frame wedge2-mid; click 97 90; key Escape; key Escape'
# 死路：游標停在 U2 的 4、5 號焊盤之間的間隙（走不進去）
run wdead 'start 92.5 102; glide 92.5 102 102.5 102; frame wdead-mid; click 102.5 102; frame wdead-click; key Escape; key Escape'
# 先穿進 U2 的焊盤再出到右邊（路徑會不會記得穿過的那一側）
run whist 'start 92.5 102; glide 92.5 102 102.5 99.5; frame whist-in; glide 102.5 99.5 108 102; frame whist-out; click 108 102; key Escape; key Escape'
echo finished
