#!/bin/sh
# KiCad 10.0.8 手動佈線（15-I）第三輪：網路類別與預定義尺寸（訊息面板的 Track Width／Min Clearance 來源文字）、
# 從背面焊盤開始、從走線中間開始（切斷？）、Backspace（Undo Last Segment）、SMD 起點按 PgDn（加過孔？）。
# 板子：routedemo.py rules（N1 是 Power 類別 0.4／0.3、預定義線寬 0.5、過孔 0.8／0.4）。
# 執行方式：sh runrec.sh rec-pcb54.sh ["名稱 …"]
P=pcb54
PREP='python3 /rec/routedemo.py "/tmp/cu/$name" rules >/dev/null'
. /t/pcbdraw-lib.sh
frame() { $M tree " — PCB Editor" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
glide() {
  awk -v a="$1" -v b="$2" -v c="$3" -v d="$4" 'BEGIN{for(i=1;i<=8;i++){x=a+(c-a)*i/8;y=b+(d-b)*i/8; printf "%d %d\n", 660+(x-100)*28.3+0.5, 312+(y-95)*28.3+0.5}}' |
    while read -r sx sy; do xdotool mousemove "$sx" "$sy"; sleep 0.25; done
  sleep 1
}
start() { move "$1" "$2"; xdotool key x; sleep 1.2; }

# Power 類別的網路
run pw 'start 93 94; glide 93 94 101 94; frame pw-mid; click 101 94; key Escape; key Escape'
# 預定義線寬（W 換到下一個）
run tw 'move 100 108; key w; start 93 96; glide 93 96 100 96; frame tw-mid; click 100 96; key Escape; key Escape'
# 預定義過孔（' 換到下一個），V 之後點擊，再往前走
run vw "move 100 108; key apostrophe; start 93 98; glide 93 98 100 98; key v; frame vw-via; click 100 98; frame vw-after; glide 100 98 103 101; frame vw-cont; key Escape; key Escape"
# 從背面的 B1.1 開始（作用層 F.Cu）
run bk 'start 106 107; glide 106 107 100 104; frame bk-mid; dclick 100 104; frame bk-after; key Escape'
# 先畫 U1.1–J1.1，再從走線中間開始
run mid 'start 93 94; glide 93 94 110 94; click 110 94; key Escape; start 101 94; glide 101 94 104 91; frame mid-mid; dclick 104 91; key Escape'
# Backspace：兩次點擊之後退一段
run bs 'start 93 100; glide 93 100 98 105; click 98 105; glide 98 105 104 105; click 104 105; glide 104 105 106 103; frame bs-before; key BackSpace; frame bs-after; key Escape; frame bs-esc1; key Escape'
# SMD 起點按 PgDn
run pg 'start 93 100; glide 93 100 99 100; key Next; frame pg-pgdn; glide 99 100 100 104; frame pg-moved; dclick 100 104; key Escape'
echo finished
