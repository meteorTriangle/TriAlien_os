#!/bin/sh
# KiCad 10.0.8 符號編輯器的工具進行中復原（D12A-65）：載入 /c/sym.kicad_sym 的符號（名稱在 /c/name.txt），
# 先畫好一個矩形（已提交），再畫折線點兩個點後按 Ctrl+Z，看被復原的是畫到一半的點還是剛提交的矩形，截圖到 /out/undo2-*.png，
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
shot() { import -window root /out/undo2-$1.png; }
$M open " — Symbol Editor" "Place/Draw Rectangles"; sleep 1
xdotool mousemove 620 150 click 1; sleep 0.6
xdotool mousemove 690 205 click 1; sleep 0.8
shot rect-done
$M open " — Symbol Editor" "Place/Draw Lines"; sleep 1
xdotool mousemove 740 150 click 1; sleep 0.6
xdotool mousemove 800 220 click 1; sleep 0.6
xdotool mousemove 860 160; sleep 0.8; shot poly2
xdotool key ctrl+z; sleep 1; xdotool mousemove 865 165; sleep 0.8; shot after-ctrlz
xdotool key Escape; sleep 1; shot after-esc
xdotool key ctrl+z; sleep 1; xdotool mousemove 870 170; sleep 0.8; shot after-ctrlz-idle
