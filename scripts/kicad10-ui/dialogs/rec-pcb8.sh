#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的編輯操作，第三段（15-C，慢速拖曳：框選方向與拖曳移動）：closeup 板（pcbdemo.py），1400×900、Home 後 Zoom 7.91，
# 板座標 (X, Y) mm 在螢幕上是 (660 + (X − 100)·28.3, 312 + (Y − 95)·28.3)（rec-pcb3 的 close-fill.png 量的）。
# 每一步截圖＋控制項樹（pcb8-<名稱>.png／.txt）；改板子的步驟存檔後複製成 pcb8-<名稱>.kicad_pcb，再 Ctrl+Z 還原。
# 拖曳改成慢慢移動（20 步、每步 50 ms），放開前先截一張（-live）看框的樣子：
#   cross       右→左的框只橫切 B.Cu 走線中段          inside    同一個框左→右
#   fpdrag      在 P2 的絲印線上拖 (2, 1) mm          trkdrag   在 F.Cu 走線上拖 (2, 1) mm
# 執行方式：sh runrec.sh rec-pcb8.sh
. /t/common.sh
python3 /rec/pcbdemo.py /tmp/cu
pcbnew /tmp/cu/closeup.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
cp /tmp/cu/closeup.kicad_pcb /out/pcb8-orig.kicad_pcb
snap() {
  import -window root "/out/pcb8-$1.png"
  $M tree " — PCB Editor" "/out/pcb8-$1.txt" >/dev/null 2>&1 || true
}
save() {
  xdotool key ctrl+s; sleep 3
  setup_wizard
  cp /tmp/cu/closeup.kicad_pcb "/out/pcb8-$1.kicad_pcb"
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

sdrag() {
  xdotool mousemove "$1" "$2"; sleep 0.5
  xdotool mousedown 1; sleep 0.4
  for i in $(seq 1 20); do xdotool mousemove $(($1 + ($3 - $1) * i / 20)) $(($2 + ($4 - $2) * i / 20)); sleep 0.05; done
  sleep 0.6; snap "$5-live"
  xdotool mouseup 1; sleep 2; snap "$5"
}

xdotool key Home; sleep 3
snap start

sdrag 700 400 620 370 cross; esc
sdrag 620 370 700 400 inside; esc
sdrag 598 650 655 678 fpdrag; save fpdrag
undo
sdrag 520 312 577 340 trkdrag; save trkdrag
undo

pkill -9 pcbnew; sleep 2
ls -la /out/pcb8-* >&2
