#!/bin/sh
# KiCad 10.0.8 封裝編輯器的實際畫面（D14-1）：把官方函式庫的幾個封裝放進空電路板，在 PCB 編輯器選取後 Ctrl+E 以封裝編輯器開啟，
# 截圖與讀控制項樹到 /out（<名稱>.png、<名稱>.txt）。執行方式同 rec-sch.sh，腳本換成 /t/rec-fp.sh。
. /t/common.sh
mkboard() { # <名稱> <函式庫目錄> <封裝檔名（不含副檔名）>
  python3 - "$1" "$2" "$3" <<'PY'
import re, sys, os
name, lib, fp = sys.argv[1:4]
src = open(f'/usr/share/kicad/footprints/{lib}.pretty/{fp}.kicad_mod').read()
src = re.sub(r'\n\s*\(version [^)]*\)', '', src, count=1)
src = re.sub(r'\n\s*\(generator [^)]*\)', '', src, count=1)
src = re.sub(r'\n\s*\(generator_version [^)]*\)', '', src, count=1)
src = src.replace(f'(footprint "{fp}"', f'(footprint "{lib}:{fp}"', 1)
src = re.sub(r'(\(layer "F\.Cu"\))', r'\1\n\t(at 100 100)', src, count=1)
os.makedirs(f'/tmp/fp/{name}', exist_ok=True)
open(f'/tmp/fp/{name}/{name}.kicad_pcb', 'w').write('(kicad_pcb (version 20260206) (generator "pcbnew") (generator_version "10.0") (general (thickness 1.6) (legacy_teardrops no)) (paper "A4") (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (9 "F.Adhes" user "F.Adhesive") (11 "B.Adhes" user "B.Adhesive") (13 "F.Paste" user) (15 "B.Paste" user) (5 "F.SilkS" user "F.Silkscreen") (7 "B.SilkS" user "B.Silkscreen") (1 "F.Mask" user) (3 "B.Mask" user) (17 "Dwgs.User" user "User.Drawings") (19 "Cmts.User" user "User.Comments") (21 "Eco1.User" user "User.Eco1") (23 "Eco2.User" user "User.Eco2") (25 "Edge.Cuts" user) (27 "Margin" user) (31 "F.CrtYd" user "F.Courtyard") (29 "B.CrtYd" user "B.Courtyard") (35 "F.Fab" user) (33 "B.Fab" user)) (setup (pad_to_mask_clearance 0)) (net 0 "")\n' + src + '\n)\n')
open(f'/tmp/fp/{name}/{name}.kicad_pro', 'w').write('{}')
PY
}
mkboard soic Package_SO SOIC-8_3.9x4.9mm_P1.27mm
mkboard hdr Connector_PinHeader_2.54mm PinHeader_1x04_P2.54mm_Vertical
mkboard mh MountingHole MountingHole_3.2mm_M3
mkboard sma Connector_Coaxial SMA_Amphenol_132134-10_Vertical
mkboard pot Potentiometer_THT Potentiometer_Alps_RK09K_Single_Horizontal
mkboard led LED_SMD LED_Osram_Lx_P47F_D2mm_ReverseMount
mkboard ant RF_Antenna Texas_SWRA416_868MHz_915MHz
for n in soic hdr mh sma pot led ant; do
  pcbnew /tmp/fp/$n/$n.kicad_pcb >/dev/null 2>&1 &
  for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 5; setup_wizard; sleep 1
  w=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
  xdotool windowactivate --sync "$w"; sleep 1
  xdotool mousemove 700 450 click 1; sleep 1
  xdotool key ctrl+a; sleep 1
  import -window root /out/$n-pcb.png
  xdotool key ctrl+e; sleep 6
  $M list > /out/$n-windows.txt 2>&1
  fw=$(xdotool search --name " — Footprint Editor" | head -1)
  xdotool windowmove "$fw" 0 0 windowsize "$fw" 1400 900; sleep 3
  xdotool windowactivate --sync "$fw"; sleep 1
  import -window root /out/$n-fp.png
  $M tree "Footprint Editor" /out/$n-fp.txt >/dev/null 2>&1 || true
  # Appearance 的 Objects 分頁
  pos=$(grep "page tab 'Objects'" /out/$n-fp.txt | grep -v hidden | sed -n 's/.*@\([0-9]*\),\([0-9]*\) .*/\1 \2/p' | head -1)
  if [ -n "$pos" ]; then
    set -- $pos
    xdotool mousemove $(($1 + 20)) $(($2 + 12)) click 1; sleep 2
    import -window root /out/$n-fp-objects.png
    $M tree "Footprint Editor" /out/$n-fp-objects.txt >/dev/null 2>&1 || true
  fi
  pkill -9 pcbnew; sleep 2
done
