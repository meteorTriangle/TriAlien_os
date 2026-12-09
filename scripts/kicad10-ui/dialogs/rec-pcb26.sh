#!/bin/sh
# KiCad 10.0.8 放置與排列（15-H）第一輪：closeup 板上的畫布右鍵選單（空白處、封裝、走線、過孔、文字、多選），
# Move Exactly（Shift+M）、Position Relative To（Shift+P）、Create Array（Ctrl+T）對話框的控制項，
# 以及不必輸入文字就能存檔比對的操作：鎖定（L）、Duplicate（Ctrl+D）、Pack and Move（P）。
# 執行方式：sh runrec.sh rec-pcb26.sh ["名稱 …"]
P=pcb26
. /t/pcbdraw-lib.sh
# 在板座標 (X, Y) 按右鍵，讀出選單（含子選單）
ctx() {
  name=$3; note=$4
  set -- $(at "$1" "$2")
  xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 3; sleep 2
  shot "ctx-$name"
  $M popup "PCB ctx $name" "/out/$P-ctx-$name.md" "closeup：$note" >&2 || echo "popup 失敗：$name" >&2
  xdotool key Escape; sleep 1
}
shiftclick() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool keydown shift click 1 keyup shift; sleep 1; }

# 右鍵選單
run menus '
  ctx 94 92.5 empty "板上空白處（A 區）按右鍵"
  key Escape; ctx 95 106 fp "封裝 P1 按右鍵（右鍵同時選取）"
  key Escape; ctx 96.5 95 track "F.Cu 走線 (93,95)–(100,95) 中點按右鍵"
  key Escape; ctx 107 95 via "微孔 (107,95) 按右鍵"
  key Escape; ctx 102.5 91.5 text "板上文字 CLOSEUP 按右鍵"
  key Escape; click 95 106; shiftclick 99 107; ctx 99 107 multi "選 P1、Shift 加選 P2 後在 P2 上按右鍵"
  key Escape; ctx 108 104 back "背面封裝 B1 按右鍵"
'
# 三個對話框（只讀控制項，Escape 關掉）
run dialogs '
  click 95 106
  key shift+m; dlg mx-dlg; key Escape; nodialogs mx
  click 95 106
  key shift+p; dlg pr-dlg; key Escape; nodialogs pr
  click 95 106
  key ctrl+t; dlg arr-dlg; key Escape; nodialogs arr
'
# 鎖定：選 P1 按 L（存檔看 locked 寫在哪裡）；再選走線按 L
run lock 'click 95 106; key l; key Escape; click 96.5 95; key l; key Escape'
# Duplicate：選 P1，Ctrl+D 後游標往右下移 3 mm、按一下放下
run dup 'click 95 106; key ctrl+d; move 98 109; sleep 1; xdotool click 1; sleep 1.5; key Escape'
# Pack and Move：選 P1、P2、B1，按 P，在 (100, 100) 放下
run pack 'click 95 106; shiftclick 99 107; shiftclick 108 104; key p; move 100 100; sleep 1.5; shot pack-live; xdotool click 1; sleep 1.5; key Escape'
echo done
