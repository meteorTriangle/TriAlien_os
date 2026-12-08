#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的編輯操作，第二段（15-C，補 rec-pcb6 沒量到的）：closeup 板（pcbdemo.py），1400×900、Home 後 Zoom 7.91，
# 板座標 (X, Y) mm 在螢幕上是 (660 + (X − 100)·28.3, 312 + (Y − 95)·28.3)（rec-pcb3 的 close-fill.png 量的）。
# 每一步截圖＋控制項樹（pcb7-<名稱>.png／.txt）；改板子的步驟存檔後複製成 pcb7-<名稱>.kicad_pcb，再 Ctrl+Z 還原。
#   box-cross   右→左框選，框只橫切 B.Cu 走線中段（不含端點與過孔）
#   box-in      同一個框左→右
#   rot-pair    F.Cu 圓弧＋Shift 點 In1 走線，按 R（多選旋轉中心是否吸附格點、是否含線寬）
#   rot-arc     只選圓弧按 R              rot-track   只選 F.Cu 走線按 R
#   flip-pair   F.Cu 走線＋In1 走線按 F（多選翻面中心與層）
#   width       F.Cu 走線選取後點 Properties 的 Width 值改成 0.4
#   drag2       在 P2 的 2 號焊盤上慢慢拖 (2, 1) mm
# 執行方式：sh runrec.sh rec-pcb7.sh
. /t/common.sh
python3 /rec/pcbdemo.py /tmp/cu
pcbnew /tmp/cu/closeup.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
cp /tmp/cu/closeup.kicad_pcb /out/pcb7-orig.kicad_pcb
snap() {
  import -window root "/out/pcb7-$1.png"
  $M tree " — PCB Editor" "/out/pcb7-$1.txt" >/dev/null 2>&1 || true
}
save() {
  xdotool key ctrl+s; sleep 3
  setup_wizard
  cp /tmp/cu/closeup.kicad_pcb "/out/pcb7-$1.kicad_pcb"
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

drag 700 400 620 370; snap box-cross; esc
drag 620 370 700 400; snap box-in; esc

click 533 524
xdotool keydown shift; xdotool mousemove 773 369 click 1; xdotool keyup shift; sleep 2; snap pair
xdotool key r; sleep 2; snap rot-pair; save rot-pair
undo

click 533 524
xdotool key r; sleep 2; snap rot-arc; save rot-arc
undo

click 540 312
xdotool key r; sleep 2; snap rot-track; save rot-track
undo

click 540 312
xdotool keydown shift; xdotool mousemove 773 369 click 1; xdotool keyup shift; sleep 2
xdotool key f; sleep 2; snap flip-pair; save flip-pair
undo

click 540 312
xdotool mousemove 220 262 click 1; sleep 1; snap width-click
xdotool click --repeat 2 1; sleep 1; snap width-edit
xdotool key ctrl+a; xdotool type --delay 80 "0.4"; xdotool key Return; sleep 2
xdotool mousemove 730 750; sleep 1
snap width; save width
undo

xdotool mousemove 632 616; sleep 0.5
xdotool mousedown 1; sleep 0.4
x=632; y=616
for i in $(seq 1 19); do x=$((632 + 3 * i)); y=$((616 + 28 * i / 19)); xdotool mousemove $x $y; sleep 0.05; done
sleep 0.5; snap drag2-live
xdotool mouseup 1; sleep 2; snap drag2; save drag2
undo

pkill -9 pcbnew; sleep 2
ls -la /out/pcb7-* >&2
