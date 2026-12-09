#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的偏好設定（15-H4）：rec-pcb2 錄了各頁的畫面，這裡補各頁下拉選單的選項（combos.py，pcbprefs2-<頁>-choices.txt），
# 以及預設的 pcbnew.json（改設定前，KiCad 第一次存的使用者設定）。
# 頁面樹不在 AT-SPI 中，以座標點選（同 rec-pcb2）。執行方式：sh runrec.sh rec-pcb46.sh
. /t/common.sh
rm -rf /tmp/pcb && mkdir -p /tmp/pcb && cp -r /corpus/demos/pic_programmer /tmp/pcb/
pcbnew /tmp/pcb/pic_programmer/pic_programmer.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
prefs() {
  xdotool mousemove 700 450 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  xdotool key ctrl+comma; sleep 5
  P=$(xdotool search --name "^Preferences$" | head -1)
  xdotool windowmove "$P" 0 0 windowsize "$P" 1380 860; sleep 3
}
prefs
for p in display:221 grids:242 origins:263 editing:284 colors:305; do
  n=${p%%:*}; y=${p#*:}
  xdotool mousemove 76 "$y" click 1; sleep 3
  python3 /t/combos.py Preferences 2>&1 | grep COMBO > "/out/pcbprefs2-$n-choices.txt"
  import -window root "/out/pcbprefs2-$n.png"
done
xdotool key Escape; sleep 2
pkill pcbnew; sleep 4
cp "$HOME/.config/kicad/10.0/pcbnew.json" /out/pcbprefs2-pcbnew.json 2>/dev/null || echo "no pcbnew.json" >&2
pkill -9 pcbnew; sleep 1
echo finished
