#!/bin/sh
# KiCad 10.0.8 原理圖的圖形繪製（D12A-48）：在空白原理圖上用 Place 選單的 Draw Lines、Rectangles、Circles、Arcs、Bezier Curve、
# Text Boxes、Tables 各畫一個（點擊次數照 KiCad 的互動），每一步截圖 /out/draw-*.png，跳出的對話框讀出控制項樹，最後存檔並複製到
# /out/draw.kicad_sch（檔案格式的依據）。執行方式同 rec-sch.sh，腳本換成 /t/rec-draw.sh。
. /t/common.sh
mk draw ''
open_sch draw
P() { $M open "draw — Schematic Editor" "Place/$1"; sleep 1; }
c() { xdotool mousemove "$1" "$2" click 1; sleep 0.8; }
mv() { xdotool mousemove "$1" "$2"; sleep 0.8; }
shot() { import -window root "/out/draw-$1.png"; }
esc() { xdotool key Escape; sleep 0.8; }
# 按目前對話框（grab_dialog 找到的 $T）的 OK 按鈕
okdlg() {
  pos=$($M tree "$T" 2>/dev/null | grep "button 'OK'" | head -1 | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\) \([0-9]*\)x\([0-9]*\).*/\1 \2 \3 \4/p')
  hdr=$($M tree "$T" 2>/dev/null | head -1); fx=$(echo "$hdr" | sed -n 's/.*@\([0-9]*\),\([0-9]*\)$/\1/p'); fy=$(echo "$hdr" | sed -n 's/.*@\([0-9]*\),\([0-9]*\)$/\2/p')
  set -- $pos; [ -n "$pos" ] && xdotool mousemove $((fx + $1 + $3 / 2)) $((fy + $2 + $4 / 2)) click 1; sleep 1.5
}
# Lines：兩點一段，雙擊結束
P "Draw Lines"; c 400 300; mv 500 300; shot line1; c 500 300; mv 500 360; shot line2
xdotool mousemove 500 360 click --repeat 2 --delay 80 1; sleep 1; esc
# Rectangle：兩個角
P "Draw Rectangles"; c 600 300; mv 700 380; shot rect1; c 700 380; shot rect2; esc
# Circle：圓心、半徑
P "Draw Circles"; c 820 340; mv 860 340; shot circle1; c 860 340; shot circle2; esc
# Arc：起點、終點、弧的位置
P "Draw Arcs"; c 400 500; mv 500 500; shot arc1; c 500 500; mv 450 460; shot arc2; c 450 460; shot arc3; esc
# Bezier：起點、終點、兩個控制點
P "Draw Bezier Curve"; c 600 500; mv 700 500; shot bez1; c 700 500; mv 620 440; shot bez2; c 620 440; mv 680 440; shot bez3; c 680 440; shot bez4; esc; esc
# Text box：兩個角，之後跳出對話框
P "Draw Text Boxes"; c 800 480; mv 900 540; shot tbox1; c 900 540; sleep 1.5
grab_dialog draw-tbox-dialog
xdotool type --delay 60 "TB"; sleep 0.5
okdlg
# Table：起點，移動決定欄列數，第二點
P "Draw Tables"; c 400 650; mv 560 720; shot table1; c 560 720; sleep 1.5; shot table2
grab_dialog draw-table-dialog && okdlg
esc
xdotool key ctrl+s; sleep 3
cp /tmp/ctxdemo/draw/draw.kicad_sch /out/draw.kicad_sch
shot final
