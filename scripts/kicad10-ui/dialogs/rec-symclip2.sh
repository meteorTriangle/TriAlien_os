#!/bin/sh
# 反方向（D12A-63）：把本專案符號編輯器複製出的文字（/c/clip-ours-sym.txt）貼進 KiCad 10.0.8 的符號編輯器，存檔後把符號庫放到 /out/pasted-sym.kicad_sym，
# 檢查 KiCad 是否接受（複製與貼上的項目數一致）。執行：另掛 -v /tmp/clips-sym:/c:ro，腳本換成 /t/rec-symclip2.sh。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
$M open " — Schematic Editor" "Tools/Symbol Editor"
for _ in $(seq 60); do $M list 2>/dev/null | grep -q -- " — Symbol Editor" && break; sleep 1; done
sleep 8
w=$(xdotool search --name " — Symbol Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 2
load() {
  xdotool mousemove 150 117 click 1; sleep 0.5
  xdotool key ctrl+a; xdotool type --delay 60 "$1"; sleep 2
  xdotool key Down; sleep 0.5; xdotool key Down; sleep 0.5; xdotool key Return; sleep 3
}
blank() { xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 0.5; }
center() { blank; xdotool mousemove 855 474 click 1; sleep 1.5; }
load XRECT; blank
python3 /rec/xclip.py set /c/clip-ours-sym.txt &
XC=$!
sleep 1
xdotool mousemove 700 400; sleep 0.5
xdotool key ctrl+v; sleep 2
import -window root /out/pasted-sym-before-click.png
xdotool click 1; sleep 1
import -window root /out/pasted-sym.png
xdotool key ctrl+s; sleep 3
cp /tmp/sp/demo.kicad_sym /out/pasted-sym.kicad_sym
kill $XC 2>/dev/null
