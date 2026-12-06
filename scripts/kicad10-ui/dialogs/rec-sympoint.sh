#!/bin/sh
# KiCad 10.0.8 符號編輯器的點編輯器（D12A-64）：載入 /c/sym.kicad_sym 的第一個符號（庫名 demo），選取矩形，截圖看把手；
# 之後拖曳指定把手（/c/drag.txt 每行「起點 x y 終點 x y 檔名」，螢幕座標），存檔並把符號庫放到 /out/point-<檔名>.kicad_sym。
# 執行：另掛 -v /tmp/pe:/c:ro，腳本換成 /t/rec-sympoint.sh。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
cp /c/sym.kicad_sym /tmp/sp/demo.kicad_sym
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
$M open " — Schematic Editor" "Tools/Symbol Editor"
for _ in $(seq 60); do $M list 2>/dev/null | grep -q -- " — Symbol Editor" && break; sleep 1; done
sleep 8
w=$(xdotool search --name " — Symbol Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 2
xdotool mousemove 150 117 click 1; sleep 0.5
xdotool key ctrl+a; xdotool type --delay 60 "$(cat /c/name.txt)"; sleep 2
xdotool key Down; sleep 0.5; xdotool key Down; sleep 0.5; xdotool key Return; sleep 3
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
xdotool key Home; sleep 1
import -window root /out/point-loaded.png
read SX SY < /c/select.txt
xdotool mousemove $SX $SY click 1; sleep 1.5
import -window root /out/point-selected.png
n=0
while read -r x0 y0 x1 y1 name; do
  [ -z "$name" ] && continue
  xdotool mousemove 1300 820 click 1; sleep 0.3; xdotool key Escape; sleep 0.3
  xdotool mousemove $SX $SY click 1; sleep 1
  xdotool mousemove $x0 $y0; sleep 0.5
  xdotool mousedown 1; sleep 0.4
  xdotool mousemove $(( (x0 + x1) / 2 )) $(( (y0 + y1) / 2 )); sleep 0.3
  xdotool mousemove $x1 $y1; sleep 0.5
  xdotool mouseup 1; sleep 1
  import -window root /out/point-$name.png
  xdotool key ctrl+s; sleep 2
  cp /tmp/sp/demo.kicad_sym /out/point-$name.kicad_sym
  xdotool key ctrl+z; sleep 1
done < /c/drag.txt
