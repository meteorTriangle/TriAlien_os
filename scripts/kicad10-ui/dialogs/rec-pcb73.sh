#!/bin/sh
# KiCad 10.0.8：單線長度調校（Tune Length of a Single Track，熱鍵 7，16-K1）。routedemo `rules tune`：L1 直線 A1 (92.5,94) →
# B1 (112.5,94)；L2 有轉角 (92.5,100)→(104,100)→(107,103)→(112.5,103)；另有兩組差分對（16-L 用，見 routedemo.py）。
# 按 7 之後點走線上的起點、8 步滑到終點、截圖（-mid）、點擊固定。
# 執行方式：sh runrec.sh rec-pcb73.sh ["名稱 …"]
P=pcb73
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }

board rules tune
# 按 7 在 L1 上從 95 拉到 110、固定
run t0 "move 95 94; key 7; frame t0-start; click 95 94; frame t0-click; glide 95 94 110 94; frame t0-mid; click 110 94; frame t0-done; key Escape; key Escape"
# Length Tuning Settings（Ctrl+L）：待命時、調校中
run tset "move 95 94; key 7; key ctrl+l; dlg tset-dlg; key Escape; click 95 94; glide 95 94 104 94; key ctrl+l; dlg tset-dlg2; key Escape; frame tset-after; key Escape; key Escape"
# 右鍵選單：調校中、待命時
run tctx "move 95 94; key 7; ctx tctx-idle; click 95 94; glide 95 94 104 94; ctx tctx; key Escape; key Escape"
echo finished
