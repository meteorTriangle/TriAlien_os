#!/bin/sh
# KiCad 10.0.8 PCB 編輯器（15-B 補錄）：用 pcbdemo.py 的 closeup 板，專案檔加上預設線寬 0.25／0.4 與過孔 0.6/0.3、0.8/0.4，
# 記下 Track／Via 下拉的項目文字（pcb4-start.txt）；點選 F.Cu 走線、過孔、焊盤、B.Cu 走線時的 Properties 與訊息面板
# （pcb4-track／via／pad／btrack）；Appearance 的 Nets 分頁展開 Net Display Options（pcb4-netopts）、
# Layers 分頁展開 Layer Display Options（pcb4-layeropts）、Objects 分頁捲到底（pcb4-objscroll）；游標停在過孔上的狀態列（pcb4-hover）。
# 點選的位置是 rec-pcb3 的 close-fill.png（同一塊板、1400×900、Home 之後 Zoom 7.91）量出來的。
# 執行方式：sh runrec.sh rec-pcb4.sh
. /t/common.sh
python3 /rec/pcbdemo.py /tmp/cu
python3 -c "
import json
d = {'board': {'design_settings': {'track_widths': [0.0, 0.25, 0.4],
     'via_dimensions': [{'diameter': 0.0, 'drill': 0.0}, {'diameter': 0.6, 'drill': 0.3}, {'diameter': 0.8, 'drill': 0.4}],
     'diff_pair_dimensions': [{'gap': 0.0, 'via_gap': 0.0, 'width': 0.0}]}}, 'meta': {'filename': 'closeup.kicad_pro', 'version': 3}}
json.dump(d, open('/tmp/cu/closeup.kicad_pro', 'w'), indent=2)
"
pcbnew /tmp/cu/closeup.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
snap() {
  import -window root "/out/pcb4-$1.png"
  $M tree " — PCB Editor" "/out/pcb4-$1.txt" >/dev/null 2>&1 || true
}
# 依控制項樹裡的文字找位置點下去（標籤左邊 8 px、垂直置中）
click_label() {
  $M tree " — PCB Editor" /tmp/t.txt >/dev/null 2>&1 || true
  p=$(grep -v hidden /tmp/t.txt | grep -m1 "'$1' @" | sed -E "s/.*'$1' @([0-9]+),([0-9]+) ([0-9]+)x([0-9]+).*/\1 \2 \3 \4/")
  echo "click_label $1 -> $p" >&2
  [ -n "$p" ] || return 0
  set -- $p
  xdotool mousemove $(($1 + 8)) $(($2 + $4 / 2)) click 1; sleep 2
}
xdotool key Home; sleep 3
snap start
xdotool mousemove 540 312 click 1; sleep 2
snap track
xdotool key Escape; sleep 1
xdotool mousemove 660 312 click 1; sleep 2
snap via
xdotool key Escape; sleep 1
xdotool mousemove 632 618 click 1; sleep 2
snap pad
xdotool key Escape; sleep 1
xdotool mousemove 660 410 click 1; sleep 2
snap btrack
xdotool key Escape; sleep 1
xdotool mousemove 660 312; sleep 2
snap hover
xdotool mousemove 1352 160 click 1; sleep 2
snap nets
click_label "Net Display Options"
snap netopts
xdotool mousemove 1203 160 click 1; sleep 2
click_label "Layer Display Options"
snap layeropts
xdotool mousemove 1281 160 click 1; sleep 2
xdotool mousemove 1280 400
for _ in $(seq 12); do xdotool click 5; sleep 0.2; done
sleep 1
snap objscroll
pkill -9 pcbnew; sleep 2
ls -la /out/pcb4-* >&2
