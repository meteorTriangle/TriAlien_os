#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的偏好設定（15-A）：Preferences › PCB Editor 的各頁（截圖與控制項樹 pcbprefs-<頁>.png／.txt），
# 以及 Toolbars 頁勾選 Customize toolbars 後按 OK，KiCad 寫出的預設工具列 pcbnew-toolbars.json（D12A-11 的做法）。
# 頁面樹不在 AT-SPI 中，以座標點選（rec-pcb.sh 的 pcb-prefs.png：視窗在 0,0、1380x860）。執行方式：sh runrec.sh rec-pcb2.sh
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
for p in display:221 grids:242 origins:263 editing:284 colors:305 toolbars:326; do
  n=${p%%:*}; y=${p#*:}
  xdotool mousemove 76 "$y" click 1; sleep 3
  import -window root "/out/pcbprefs-$n.png"
  $M tree Preferences "/out/pcbprefs-$n.txt" >/dev/null 2>&1 || true
done
python3 /t/combos.py Preferences 2>&1 | grep COMBO > /out/pcbprefs-toolbars-choices.txt
# Customize toolbars：在控制項樹找核取方塊的位置（相對於對話框；對話框在 0,0，另加標題列）
hdr=$($M tree Preferences | head -1)
fx=$(echo "$hdr" | sed -n 's/.*@\([0-9]*\),\([0-9]*\)$/\1/p'); fy=$(echo "$hdr" | sed -n 's/.*@\([0-9]*\),\([0-9]*\)$/\2/p')
pos=$(grep "check box 'Customize toolbars'" /out/pcbprefs-toolbars.txt | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\) \([0-9]*\)x\([0-9]*\).*/\1 \2 \3 \4/p' | head -1)
echo "frame $fx,$fy customize $pos" >&2
set -- $pos
xdotool mousemove $((${fx:-0} + $1 + 8)) $((${fy:-0} + $2 + $4 / 2)) click 1; sleep 3
import -window root /out/pcbprefs-toolbars-on.png
$M tree Preferences /out/pcbprefs-toolbars-on.txt >/dev/null 2>&1 || true
# OK
ok=$(grep "button 'OK'" /out/pcbprefs-toolbars-on.txt | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\) \([0-9]*\)x\([0-9]*\).*/\1 \2 \3 \4/p' | head -1)
set -- $ok
xdotool mousemove $((${fx:-0} + $1 + $3 / 2)) $((${fy:-0} + $2 + $4 / 2)) click 1; sleep 4
ls -la "$HOME/.config/kicad/10.0/toolbars/" >&2 || true
cp "$HOME/.config/kicad/10.0/toolbars/"*.json /out/ 2>/dev/null || echo "no toolbars json" >&2
pkill -9 pcbnew; sleep 2
ls -la /out/pcbprefs-* /out/*toolbars*.json >&2
