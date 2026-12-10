#!/bin/sh
# KiCad 10.0.8：Phase 16 的準備（16-0）。新的測試板（routedemo.py obst／quad／diff，rules 版）各開一次存檔，當作之後錄製的
# 起點（packages/pcb-core/fixtures/route/base-<種類>.kicad_pcb）；15-I 剩下的差異：放大看線頭（中心線）、
# 靠近別的網路類別（obst 板的 P1 是 Power，間距 0.3）時訊息面板的 Min Clearance。
# 執行方式：sh runrec.sh rec-pcb55.sh ["名稱 …"]
P=pcb55
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }

# 新板子：只開啟、截圖、存檔
board rules obst; run obst ''
board rules quad; run quad 'frame quad-open'
board rules diff; run diff ''
# 線頭放大：U1.1 往右拉到 (101,94)，再以游標為中心放大三次
board; run head 'start 93 94; glide 93 94 101 94; frame head; key F1; frame head-z1; key F1; frame head-z2; key F1; frame head-z3; key Escape; key Escape'
# Min Clearance：A 網路（Default）從 S1.1 往 P1（X1，Power）靠近；B 網路靠近 U2 的一排焊盤（X2～X7，Default）
board rules obst; run clr 'start 92.5 93; glide 92.5 93 96.5 93; frame clr-far; glide 96.5 93 99.5 93; frame clr-near; glide 99.5 93 100.5 93; frame clr-touch; key Escape; key Escape'
board rules obst; run clr2 'start 92.5 102; glide 92.5 102 99.5 102; frame clr2-near; key Escape; key Escape'
echo finished
