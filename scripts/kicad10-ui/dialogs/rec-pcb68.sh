#!/bin/sh
# KiCad 10.0.8：拖曳走線的補充（16-H，看過 rec-pcb67 之後）。板子同 rec-pcb67（routedemo `routed drag`）。
# G 拖一段時動的是哪一個轉角（rec-pcb67 gseg1、gseg 都是起點那個）：游標靠近終點、起點接焊盤、斜段靠近接焊盤的終點；
# D 拖得比這段長度的一半還遠時（兩頭 45° 的接線會交叉）。
# 執行方式：sh runrec.sh rec-pcb68.sh ["名稱 …"]
P=pcb68
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
drag() { echo "move $2 $3; key $1; glide $2 $3 $4 $5; frame \$name-mid; click $4 $5; key Escape"; }

board routed drag
run gsegn "$(drag g 102 94 102 92)"
run gsegp "$(drag g 94 94 94 92)"
run gdiag "$(drag g 108.5 98.5 109.5 97.5)"
run dbig "$(drag d 100 94 100 91)"
echo finished
