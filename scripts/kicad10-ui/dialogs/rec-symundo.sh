#!/bin/sh
# KiCad 10.0.8 符號編輯器的工具進行中復原（D12A-65）：載入 /c/sym.kicad_sym 的符號（名稱在 /c/name.txt），
# 畫折線點三個點後依序按 Ctrl+Z、BackSpace、Ctrl+Z，畫矩形點一下後按 Ctrl+Z，每步截圖到 /out/undo-*.png，
# 並在最後存檔，把符號庫放到 /out/undo-final.kicad_sym（看畫到一半的復原有沒有動到文件）。
# 執行：另掛 -v /tmp/pe:/c:ro，腳本換成 /t/rec-symundo.sh。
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
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
xdotool key Home; sleep 1
shot() { import -window root /out/undo-$1.png; }
$M open " — Symbol Editor" "Place/Draw Lines"; sleep 1
xdotool mousemove 700 200 click 1; sleep 0.6
xdotool mousemove 760 260 click 1; sleep 0.6
xdotool mousemove 840 220 click 1; sleep 0.6
xdotool mousemove 900 280; sleep 0.8; shot poly3
xdotool key ctrl+z; sleep 1; xdotool mousemove 905 285; sleep 0.8; shot poly-ctrlz1
xdotool key BackSpace; sleep 1; xdotool mousemove 900 280; sleep 0.8; shot poly-backspace
xdotool key ctrl+z; sleep 1; xdotool mousemove 905 285; sleep 0.8; shot poly-ctrlz2
xdotool key Escape; sleep 1; shot poly-esc
$M open " — Symbol Editor" "Place/Draw Rectangles"; sleep 1
xdotool mousemove 700 700 click 1; sleep 0.6
xdotool mousemove 800 760; sleep 0.8; shot rect1
xdotool key ctrl+z; sleep 1; xdotool mousemove 805 765; sleep 0.8; shot rect-ctrlz
xdotool key Escape; sleep 0.5; xdotool key Escape; sleep 0.5
xdotool key ctrl+s; sleep 2
cp /tmp/sp/demo.kicad_sym /out/undo-final.kicad_sym
