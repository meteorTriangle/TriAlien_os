#!/bin/sh
# KiCad 10.0.8：封裝編輯器的偏好設定各頁（D15-31；rec-pcb50 那次 Ctrl+E 選到多個物件、開成 Update Footprints，這裡重錄）。
# 只含一個封裝的板子 → Ctrl+A、Ctrl+E 開封裝編輯器 → Preferences：Footprint Editor 的 10 列子頁各截圖並存控制項樹；
# 第 5 列（Colors）分段捲動存樹（色票清單在捲動區外的項目才有座標）；主題下拉；Origins 改 X 向左／Y 向上後狀態列；
# 關掉封裝編輯器後存 footprint_editor.json。
# 執行方式：sh runrec.sh rec-pcb51.sh
. /t/common.sh
HEAD='(kicad_pcb (version 20260206) (generator "pcbnew") (generator_version "10.0") (general (thickness 1.6) (legacy_teardrops no)) (paper "A4") (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (9 "F.Adhes" user "F.Adhesive") (11 "B.Adhes" user "B.Adhesive") (13 "F.Paste" user) (15 "B.Paste" user) (5 "F.SilkS" user "F.Silkscreen") (7 "B.SilkS" user "B.Silkscreen") (1 "F.Mask" user) (3 "B.Mask" user) (17 "Dwgs.User" user "User.Drawings") (19 "Cmts.User" user "User.Comments") (21 "Eco1.User" user "User.Eco1") (23 "Eco2.User" user "User.Eco2") (25 "Edge.Cuts" user) (27 "Margin" user) (31 "F.CrtYd" user "F.Courtyard") (29 "B.CrtYd" user "B.Courtyard") (35 "F.Fab" user) (33 "B.Fab" user)) (setup (pad_to_mask_clearance 0)) (net 0 "")'
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_rect (start -5 3) (end 0 5) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_circle (center 0 0) (end 1.5 0) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
 )
FP

mkdir -p /tmp/fp/t
{ echo "$HEAD"; cat /tmp/T.fp; echo ')'; } > /tmp/fp/t/t.kicad_pcb
echo '{}' > /tmp/fp/t/t.kicad_pro
pcbnew /tmp/fp/t/t.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 6; setup_wizard; sleep 1
pw=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$pw" 0 0 windowsize "$pw" 1400 900; sleep 2
xdotool windowactivate --sync "$pw"; sleep 1
xdotool mousemove 700 450 click 1; sleep 1
xdotool key ctrl+a; sleep 1
xdotool key ctrl+e; sleep 8
F=$(xdotool search --name " — Footprint Editor" | head -1)
xdotool windowmove "$F" 0 0 windowsize "$F" 1400 900; sleep 3
xdotool windowactivate --sync "$F"; sleep 1
xdotool mousemove 1100 700 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
xdotool mousemove 700 450; sleep 0.5
import -window root /out/pcb51-fpedit.png
xdotool key ctrl+comma; sleep 5
P=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$P" 0 0 windowsize "$P" 1380 860; sleep 3
import -window root /out/pcb51-open.png
y=200
for n in 1 2 3 4 5 6 7 8 9 10; do
  xdotool mousemove 76 $y click 1; sleep 3
  import -window root "/out/pcb51-row$n.png"
  $M tree "Preferences" "/out/pcb51-row$n.txt" >/dev/null 2>&1 || true
  y=$((y + 21))
done
# Colors（第 5 列）：清單捲動，每 8 格存一次樹
xdotool mousemove 76 284 click 1; sleep 3
xdotool mousemove 600 500
for k in 1 2 3 4 5 6 7 8 9 10 11 12; do
  for _ in 1 2 3 4 5 6 7 8; do xdotool click 5; sleep 0.1; done; sleep 1
  $M tree "Preferences" "/out/pcb51-colors-s$k.txt" >/dev/null 2>&1 || true
done
import -window root /out/pcb51-colors-end.png
xdotool mousemove 389 47 click 1; sleep 1.5
import -window root /out/pcb51-colors-combo.png
xdotool key Escape; sleep 1
# Origins & Axes（第 3 列）：X 向左、Y 向上
xdotool mousemove 76 242 click 1; sleep 3
xdotool mousemove 288 106 click 1; sleep 0.5
xdotool mousemove 280 183 click 1; sleep 0.5
import -window root /out/pcb51-origins-set.png
xdotool mousemove 1321 857 click 1; sleep 3
xdotool windowactivate --sync "$F"; sleep 1
xdotool mousemove 700 450; sleep 1; xdotool mousemove 761 448; sleep 1
import -window root /out/pcb51-axes.png
$M tree " — Footprint Editor" /out/pcb51-axes.txt >/dev/null 2>&1 || true
# 關掉封裝編輯器（Ctrl+W，不行就關視窗）後存設定檔
xdotool key ctrl+w; sleep 3
xdotool search --name " — Footprint Editor" >/dev/null 2>&1 && { xdotool windowclose "$F" 2>/dev/null; sleep 3; }
ls $HOME/.config/kicad/10.0/ >&2
cp $HOME/.config/kicad/10.0/footprint_editor.json /out/pcb51-footprint_editor.json 2>&1
pkill -9 pcbnew; sleep 1
echo finished
