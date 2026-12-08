#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的編輯操作（15-C）：closeup 板（pcbdemo.py），1400×900、Home 後 Zoom 7.91，
# 板座標 (X, Y) mm 在螢幕上是 (660 + (X − 100)·28.3, 312 + (Y − 95)·28.3)（rec-pcb3 的 close-fill.png 量的）。
# 每一步截圖＋控制項樹（pcb6-<名稱>.png／.txt）；改板子的步驟按 Ctrl+S 後把檔案複製成 pcb6-<名稱>.kicad_pcb，再 Ctrl+Z 還原。
#   sel-fp      點 P2 的絲印線（封裝本體）        sel-ref   點 P1 的參考編號文字      sel-pad   點 P1 的焊盤
#   box-lr      左→右框選（只框住過孔）          box-rl    右→左框選（同一個框）
#   rot-fp      P2 選取後按 R                     undo      Ctrl+Z
#   rot-multi   右→左框選的結果按 R（多選的旋轉中心）
#   flip        B1（背面、30°）選取後按 F（預設翻面方向）
#   rotcw       F.Cu 走線＋Shift 點 In1 走線，按 Shift+R
#   delete      B.Cu 走線選取後按 Delete
#   move        P2 選取後按 M、游標移 (2, 1) mm、點左鍵
#   drag        在 P2 的絲印線上按住左鍵拖 (2, 1) mm
#   width       F.Cu 走線選取後在 Properties 把 Width 改成 0.4
#   rot-b1      B1 選取後按 R
# 執行方式：sh runrec.sh rec-pcb6.sh
. /t/common.sh
python3 /rec/pcbdemo.py /tmp/cu
pcbnew /tmp/cu/closeup.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
cp /tmp/cu/closeup.kicad_pcb /out/pcb6-orig.kicad_pcb
snap() {
  import -window root "/out/pcb6-$1.png"
  $M tree " — PCB Editor" "/out/pcb6-$1.txt" >/dev/null 2>&1 || true
}
save() {
  xdotool key ctrl+s; sleep 3
  setup_wizard
  cp /tmp/cu/closeup.kicad_pcb "/out/pcb6-$1.kicad_pcb"
}
undo() {
  xdotool key ctrl+z; sleep 2
  xdotool key Escape; sleep 1
}
esc() { xdotool key Escape; sleep 1; }
click() { xdotool mousemove "$1" "$2" click 1; sleep 2; }
drag() {
  xdotool mousemove "$1" "$2"; sleep 0.3
  xdotool mousedown 1; sleep 0.3
  xdotool mousemove $((($1 + $3) / 2)) $((($2 + $4) / 2)); sleep 0.3
  xdotool mousemove "$3" "$4"; sleep 0.5
  xdotool mouseup 1; sleep 2
}
run() { [ -z "$ONLY" ] || echo " $ONLY " | grep -q " $1 "; }

xdotool key Home; sleep 3
snap start

click 598 650; snap sel-fp
xdotool key r; sleep 2; snap rot-fp; save rot-fp
xdotool key ctrl+z; sleep 2; snap undo; save undo
esc

click 518 580; snap sel-ref; esc
click 518 623; snap sel-pad; esc

drag 640 290 690 335; snap box-lr; esc
drag 690 335 640 290; snap box-rl
xdotool key r; sleep 2; snap rot-multi; save rot-multi
undo

click 872 537; snap sel-b1
xdotool key f; sleep 2; snap flip; save flip
undo

click 540 312
xdotool keydown shift; xdotool mousemove 773 380 click 1; xdotool keyup shift; sleep 2; snap shift
xdotool key shift+r; sleep 2; snap rotcw; save rotcw
undo

click 660 410
xdotool key Delete; sleep 2; snap delete; save delete
undo

click 598 650
xdotool key m; sleep 1
xdotool mousemove 620 660; sleep 0.5; xdotool mousemove 655 678; sleep 1
snap move-live
xdotool click 1; sleep 2; snap move; save move
undo

drag 598 650 655 678; snap drag; save drag
undo

click 540 312
$M tree " — PCB Editor" /tmp/t.txt >/dev/null 2>&1 || true
p=$(grep -v hidden /tmp/t.txt | grep -m1 "'Width' @" | sed -E "s/.*'Width' @([0-9]+),([0-9]+) ([0-9]+)x([0-9]+).*/\1 \2 \3 \4/")
echo "Width label -> $p" >&2
if [ -n "$p" ]; then
  set -- $p
  xdotool mousemove $(($1 + 160)) $(($2 + $4 / 2)) click 1; sleep 1
  snap width-edit
  xdotool key ctrl+a; xdotool type --delay 80 "0.4"; xdotool key Return; sleep 2
  snap width; save width
  undo
fi

click 872 537
xdotool key r; sleep 2; snap rot-b1; save rot-b1
undo

pkill -9 pcbnew; sleep 2
ls -la /out/pcb6-* >&2
