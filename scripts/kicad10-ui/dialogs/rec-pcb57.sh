#!/bin/sh
# KiCad 10.0.8：Walk around（預設模式）繞過障礙物（16-B1）。obst 板（rules 版：P1 是 Power，間距 0.3）。
# 繞過單一焊盤（游標在焊盤後面、在焊盤中心、斜著穿過）、一排焊盤（U2）、別的網路的走線（Y）與過孔（Z）。
# 滑動途中多拍幾張，看路徑怎麼隨游標變；點擊後存檔看固定下來的形狀。
# 執行方式：sh runrec.sh rec-pcb57.sh ["名稱 …"]
P=pcb57
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }

board rules obst
# 單一焊盤：A 從 S1.1 往右穿過 P1（中心在同一條線上）到 (106,93)
run wpad 'start 92.5 93; glide 92.5 93 101 93; frame wpad-a; glide 101 93 103.5 93; frame wpad-b; glide 103.5 93 106 93; frame wpad-c; click 106 93; frame wpad-click; key Escape; key Escape'
# 游標停在 P1 的中心
run wpadin 'start 92.5 93; glide 92.5 93 102.5 93; frame wpadin-mid; click 102.5 93; frame wpadin-click; key Escape; key Escape'
# 斜著穿過 P1
run wdiag 'start 92.5 93; glide 92.5 93 106 96.5; frame wdiag-mid; click 106 96.5; key Escape; key Escape'
# 一排焊盤：B 從 S2.1 往右穿過 U2（X2～X7）到 (106,102)
run wrow 'start 92.5 102; glide 92.5 102 102.5 102; frame wrow-a; glide 102.5 102 106 102; frame wrow-b; click 106 102; key Escape; key Escape'
# 走線：C 從 S3.1 穿過 Y（x=100，y 106.5～110.5）到 (103,108)
run wtrk 'start 92.5 108; glide 92.5 108 103 108; frame wtrk-mid; click 103 108; key Escape; key Escape'
# 走線加過孔：C 穿過 Y、Z 的過孔 (106,108) 到 (109,108)
run wvia 'start 92.5 108; glide 92.5 108 109 108; frame wvia-mid; click 109 108; key Escape; key Escape'
echo finished
