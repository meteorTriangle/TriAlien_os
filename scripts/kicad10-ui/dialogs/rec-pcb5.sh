#!/bin/sh
# KiCad 10.0.8 PCB 編輯器（15-B 補錄）：Appearance 的兩個摺疊區。rec-pcb4 依控制項樹找標籤，
# 但「Net Display Options」「Layer Display Options」不在 AT-SPI 樹裡，這裡改用 rec-pcb4 截圖量到的座標
# （Nets 分頁 1180,529；Layers 分頁 1180,531）。展開後截圖 pcb5-netopts／pcb5-layeropts，各自的控制項樹存成 .txt。
# 執行方式：sh runrec.sh rec-pcb5.sh
. /t/common.sh
python3 /rec/pcbdemo.py /tmp/cu
pcbnew /tmp/cu/closeup.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
snap() {
  import -window root "/out/pcb5-$1.png"
  $M tree " — PCB Editor" "/out/pcb5-$1.txt" >/dev/null 2>&1 || true
}
xdotool key Home; sleep 3
xdotool mousemove 1352 160 click 1; sleep 2
xdotool mousemove 1185 529 click 1; sleep 2
snap netopts
xdotool mousemove 1203 160 click 1; sleep 2
xdotool mousemove 1185 531 click 1; sleep 2
snap layeropts
pkill -9 pcbnew; sleep 2
ls -la /out/pcb5-* >&2
