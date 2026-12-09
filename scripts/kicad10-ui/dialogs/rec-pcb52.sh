#!/bin/sh
# KiCad 10.0.8 手動佈線（15-I）第一輪：Route Single Track（X）從焊盤出發、45° 姿態與 /、中途點擊、雙擊結束、Esc、
# 走線中按 V 加過孔換層、Place Vias（Ctrl+Shift+X）、從空白處開始的走線、移動封裝時的即時飛線、Interactive Router Settings。
# 板子是 routedemo.py（外框同 closeup 板，Home 後板座標換算沿用 pcbdraw-lib.sh）；每個實驗存檔成 /out/pcb52-<名稱>.kicad_pcb。
# 執行方式：sh runrec.sh rec-pcb52.sh ["名稱 …"]
P=pcb52
PREP='python3 /rec/routedemo.py "/tmp/cu/$name" >/dev/null'
. /t/pcbdraw-lib.sh
frame() { $M tree " — PCB Editor" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
# 游標從 (x0,y0) 分 8 步滑到 (x1,y1)（路由器依滑鼠軌跡決定姿態）
glide() {
  awk -v a="$1" -v b="$2" -v c="$3" -v d="$4" 'BEGIN{for(i=1;i<=8;i++){x=a+(c-a)*i/8;y=b+(d-b)*i/8; printf "%d %d\n", 660+(x-100)*28.3+0.5, 312+(y-95)*28.3+0.5}}' |
    while read -r sx sy; do xdotool mousemove "$sx" "$sy"; sleep 0.25; done
  sleep 1
}
# 放到焊盤上按 X 開始佈線
start() { move "$1" "$2"; xdotool key x; sleep 1.2; }

# 水平：U1.1 → J1.1（同網路的焊盤，點下去就完成）
run x1 'start 93 94; glide 93 94 101 94; frame x1-mid; glide 101 94 110 94; frame x1-end; click 110 94; frame x1-after; key Escape; key Escape; frame x1-idle'
# 斜的：U1.2 → J1.2（預設姿態），與先按 / 換姿態
run x2 'start 93 96; glide 93 96 110 100; frame x2-end; click 110 100; key Escape; key Escape'
run x2p 'start 93 96; glide 93 96 110 100; key slash; frame x2p-end; click 110 100; key Escape; key Escape'
# 先往下再往右的軌跡（姿態跟著軌跡）
run x2t 'start 93 96; glide 93 96 93 100; glide 93 100 110 100; frame x2t-end; click 110 100; key Escape; key Escape'
# 中途點一下（固定前一段），再接到 J1.3
run x3 'start 93 100; glide 93 100 100 106; click 100 106; frame x3-fixed; glide 100 106 110 103; frame x3-end; click 110 103; key Escape; key Escape'
# 雙擊在空白處結束（線頭懸空）
run x4 'start 93 100; glide 93 100 100 104; dclick 100 104; frame x4-after; key Escape'
# 點一下後再移動、按 Esc：留下哪幾段
run x5 'start 93 100; glide 93 100 100 104; click 100 104; glide 100 104 104 104; frame x5-before-esc; key Escape; frame x5-esc1; key Escape; frame x5-esc2'
# 走線中按 V：加過孔、換到 B.Cu，接到背面的 B1.1
run x6 'start 93 98; glide 93 98 100 98; key v; frame x6-via; glide 100 98 106 107; frame x6-b; click 106 107; key Escape; key Escape'
# 從空白處開始（沒有網路），雙擊結束
run free 'start 96 109; glide 96 109 104 109; dclick 104 109; key Escape'
# Place Via：空白處一個、U1.1–J1.1 的走線上一個
run via1 'key ctrl+shift+x; glide 98 108 100 109; frame via1-moving; click 100 109; key Escape; frame via1-after'
run via2 'start 93 94; glide 93 94 110 94; click 110 94; key Escape; key Escape; key ctrl+shift+x; glide 99 96 101 94; frame via2-moving; click 101 94; key Escape'
# 移動 J1 時的飛線（M，移動中截圖後 Esc 取消）
run rats 'click 110 98.5; frame rats-sel; key m; glide 110 98.5 104 101; frame rats-moving; key Escape; frame rats-cancel'
# 選單：Route › Interactive Router Settings…
run settings 'menu "Route/Interactive Router Settings…"; dlg settings; key Escape'
echo finished
