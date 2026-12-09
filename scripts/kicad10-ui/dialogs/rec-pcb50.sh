#!/bin/sh
# KiCad 10.0.8：15-H4 之後的缺口補錄（D15-30）。
#  1. PCB 編輯器 Properties 面板的座標是否跟著 Origins & Axes（顯示原點、X／Y 方向）：預設與「Drill/place file origin、
#     X 向左、Y 向上」各點一次 U1 與一個過孔（截圖＋控制項樹），再雙擊 U1 開 Footprint Properties。
#  2. 封裝編輯器的偏好設定各頁（從封裝編輯器開 Preferences）：截圖、Colors 的主題下拉、存出的 footprint_editor.json。
#  3. 原理圖編輯器 Grids 頁的 ＋（Add Grid）與 ✎（Edit Grid）對話框。
# pic_programmer 在 1400×900、Zoom 1.24 時 4.437 px/mm，P106 (77.47, 44.45) 在畫面 (393, 279)。
# 執行方式：sh runrec.sh rec-pcb50.sh
. /t/common.sh
rm -rf /tmp/pcb && mkdir -p /tmp/pcb && cp -r /corpus/demos/pic_programmer /tmp/pcb/
at() { awk -v x="$1" -v y="$2" 'BEGIN{printf "%d %d", 393 + (x - 77.47) * 4.437, 279 + (y - 44.45) * 4.437}'; }
pclick() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.3; xdotool click 1; sleep 2; }
snap() { $M tree " — PCB Editor" "/out/pcb50-$1.txt" >/dev/null 2>&1 || true; import -window root "/out/pcb50-$1.png"; }
pcbnew /tmp/pcb/pic_programmer/pic_programmer.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
xdotool mousemove 700 450 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
# U1 本體內的空白處（DIP-8，第 1 腳 (179.07, 109.22)）與 U1 右邊的過孔 (189.865, 110.49)
pclick 182.88 115.5; snap u1
pclick 189.865 110.49; snap via
xdotool key Escape; sleep 0.5
# Origins & Axes：Drill/place file origin（板上 aux_axis_origin 62.23 153.67）、X 向左、Y 向上
xdotool key ctrl+comma; sleep 5
P=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$P" 0 0 windowsize "$P" 1380 860; sleep 3
xdotool mousemove 76 263 click 1; sleep 3
xdotool mousemove 238 106 click 1; sleep 0.5
xdotool mousemove 238 233 click 1; sleep 0.5
xdotool mousemove 238 310 click 1; sleep 0.5
import -window root /out/pcb50-origins.png
xdotool mousemove 1321 857 click 1; sleep 3
pclick 182.88 115.5; snap u1-aux
pclick 189.865 110.49; snap via-aux
set -- $(at 182.88 115.5); xdotool mousemove "$1" "$2"; sleep 0.3; xdotool click --repeat 2 --delay 120 1; sleep 1
grab_pcb() {
  T=''
  for _ in $(seq 30); do
    T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — PCB Editor$' | grep -v '^$' | head -1)
    [ -n "$T" ] && break; sleep 0.5
  done
  sleep 1.5
  echo "$1: $T" >&2
  [ -n "$T" ] && $M tree "$T" "/out/pcb50-$1.txt" >/dev/null 2>&1
  import -window root "/out/pcb50-$1.png"
}
grab_pcb fpprops-aux
xdotool key Escape; sleep 2
# 封裝編輯器：選 U1 後 Ctrl+E
xdotool windowactivate --sync "$W"; sleep 1
pclick 182.88 115.5
xdotool key ctrl+e; sleep 8
F=$(xdotool search --name " — Footprint Editor" | head -1)
xdotool windowmove "$F" 0 0 windowsize "$F" 1400 900; sleep 3
xdotool windowactivate --sync "$F"; sleep 1
import -window root /out/pcb50-fpedit.png
xdotool mousemove 1100 700 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
xdotool key ctrl+comma; sleep 5
P=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$P" 0 0 windowsize "$P" 1380 860; sleep 3
import -window root /out/pcb50-fpprefs-open.png
# 樹：Footprint Editor 展開在 179，子頁每列 21 px
y=200
for n in display grids origins editing colors toolbars fpdefaults gfxdefaults layernames; do
  xdotool mousemove 76 $y click 1; sleep 3
  import -window root "/out/pcb50-fpprefs-$n.png"
  y=$((y + 21))
done
# Colors 頁的主題下拉
xdotool mousemove 76 284 click 1; sleep 3
xdotool mousemove 388 46 click 1; sleep 1.5
import -window root /out/pcb50-fpprefs-colors-combo.png
xdotool key Escape; sleep 1
xdotool mousemove 340 500
for _ in $(seq 400); do xdotool click 5; done; sleep 2
import -window root /out/pcb50-fpprefs-colors-end.png
xdotool mousemove 1321 857 click 1; sleep 3
cp $HOME/.config/kicad/10.0/footprint_editor.json /out/pcb50-footprint_editor.json 2>&1
pkill -9 pcbnew; sleep 2
cp $HOME/.config/kicad/10.0/footprint_editor.json /out/pcb50-footprint_editor-closed.json 2>&1
# 原理圖編輯器：Schematic Editor › Grids 的 ＋ 與 ✎
eeschema /tmp/pcb/pic_programmer/pic_programmer.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
E=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$E" 0 0 windowsize "$E" 1400 900; sleep 3
xdotool windowactivate --sync "$E"; sleep 1
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
xdotool key ctrl+comma; sleep 5
P=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$P" 0 0 windowsize "$P" 1380 860; sleep 3
xdotool mousemove 76 200 click 1; sleep 3
import -window root /out/pcb50-schgrids.png
grab_sch() {
  sleep 2
  T=$(xdotool search --name "^Grid Settings$" | head -1)
  echo "$1: $T" >&2
  $M tree "Grid Settings" "/out/pcb50-$1.txt" >/dev/null 2>&1
  import -window root "/out/pcb50-$1.png"
}
xdotool mousemove 248 817 click 1; grab_sch sch-addgrid
xdotool key Escape; sleep 1.5
# 第 3 項（25 mils）再按 ✎
xdotool mousemove 300 108 click 1; sleep 1
xdotool mousemove 277 817 click 1; grab_sch sch-editgrid
xdotool key Escape; sleep 1.5
xdotool mousemove 1230 857 click 1; sleep 2
pkill -9 eeschema; sleep 1
echo finished
