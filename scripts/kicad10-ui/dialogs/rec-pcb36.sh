#!/bin/sh
# KiCad 10.0.8 多通道（15-H3）第三輪：規則區不在群組裡時的 Repeat Layout（無選取時的挑選、預設選項、
# 群組選項、錨點封裝、不複製走線、只選部分目標），以及 Rule Area Properties 的 Placement 頁（工作表下拉、元件類別、群組）。
# 起始檔 /out/pcb36-nogrp.kicad_pcb：pcb35 的起始檔（CH1 的 RV2 已移 (+1, +1)）拿掉四個群組。
# 板座標 (X, Y) mm 在螢幕上約是 (420 + (X − 89.46)·5.653, 184 + (Y − 43.66)·5.653)（Zoom 1.58）。
# 執行方式：sh runrec.sh rec-pcb36.sh ["名稱 …"]
P=pcb36
. /t/pcbdraw-lib.sh
B=multichannel_mixer-unrouted
openpcb() {
  rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/corpus/demos/multichannel/." /tmp/b/
  cp /out/pcb36-nogrp.kicad_pcb "/tmp/b/$B.kicad_pcb"
  pcbnew "/tmp/b/$B.kicad_pcb" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 10; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  xdotool key Home; sleep 3
  nodialogs open
}
frame() { $M tree " — PCB Editor" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
want() { [ -z "${ONLY:-}" ] || echo " $ONLY " | grep -q " $1 "; }
savepcb() { nodialogs "$1"; xdotool key ctrl+s; sleep 5; setup_wizard; cp "/tmp/b/$B.kicad_pcb" "/out/$P-$1.kicad_pcb"; }
bat() { awk -v x="$1" -v y="$2" 'BEGIN{printf "%d %d", 420 + (x - 89.46) * 5.653 + 0.5, 184 + (y - 43.66) * 5.653 + 0.5}'; }
bclick() { set -- $(bat "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 1; sleep 1.5; }
dpt() { set -- $(dlgpos "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1; }
# CH1 規則區右下段的邊
area() { bclick 151.775 140; }
# 先選規則區再開 Repeat Layout
repdlg() { openpcb; area; frame "$1-area"; menu "Tools/Multi-Channel/Repeat Layout"; sleep 3; dlg "$1-dlg"; }
repok() { shot "$1-set"; $M tree "$T" "/out/$P-$1-set.txt" >/dev/null 2>&1; $M press "$T" OK >&2 || echo "press OK 失敗" >&2; sleep 6; dlg "$1-after" || true; nodialogs "$1"; frame "$1-done"; savepcb "$1"; pkill -9 pcbnew; sleep 2; }

if want repick; then
  openpcb
  menu "Tools/Multi-Channel/Repeat Layout"; sleep 2
  frame repick-picker
  set -- $(bat 151.775 140); xdotool mousemove "$1" "$2"; sleep 1; frame repick-hover
  xdotool click 1; sleep 3
  dlg repick-dlg || true
  [ -n "$T" ] && repok repick
  pkill -9 pcbnew; sleep 2
fi
if want repgrp; then
  repdlg repgrp
  dpt 22 352
  repok repgrp
fi
if want repanchor; then
  repdlg repanchor
  $M choose "$T" "Anchor footprint:" RV2 >&2 || echo "choose 失敗" >&2; sleep 2
  repok repanchor
fi
if want repnoroute; then
  repdlg repnoroute
  dpt 20 264
  repok repnoroute
fi
if want repsub; then
  repdlg repsub
  dpt 21 169; dpt 21 192
  repok repsub
fi
# Rule Area Properties：雙擊 CH1 規則區的邊
rprops() {
  openpcb
  set -- $(bat 151.775 140); xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click --repeat 2 --delay 120 1; sleep 3
  dlg "$1-dlg"
  dpt 416 138; sleep 1
}
if want rpsheet; then
  rprops rpsheet
  $M tree "$T" "/out/$P-rpsheet-tab.txt" >/dev/null 2>&1; shot rpsheet-tab
  dpt 668 236; sleep 1.5; shot rpsheet-drop; $M popup rpsheet "/out/$P-rpsheet-popup.txt" >/dev/null 2>&1
  python3 /t/popsel.py /CH2/ >&2; sleep 1.5
  shot rpsheet-set; $M tree "$T" "/out/$P-rpsheet-set.txt" >/dev/null 2>&1
  $M press "$T" OK >&2; sleep 3; nodialogs rpsheet; frame rpsheet-done; savepcb rpsheet; pkill -9 pcbnew; sleep 2
fi
if want rpcc; then
  rprops rpcc
  dpt 285 283; dpt 470 316; xdotool key ctrl+a; xdotool type --delay 80 AMP; sleep 1
  shot rpcc-set; $M tree "$T" "/out/$P-rpcc-set.txt" >/dev/null 2>&1
  $M press "$T" OK >&2; sleep 3; nodialogs rpcc; frame rpcc-done; savepcb rpcc; pkill -9 pcbnew; sleep 2
fi
if want rpgrp; then
  rprops rpgrp
  dpt 285 363; dpt 470 396; xdotool key ctrl+a; xdotool type --delay 80 GRP1; sleep 1
  shot rpgrp-set; $M tree "$T" "/out/$P-rpgrp-set.txt" >/dev/null 2>&1
  $M press "$T" OK >&2; sleep 3; nodialogs rpgrp; frame rpgrp-done; savepcb rpgrp; pkill -9 pcbnew; sleep 2
fi
if want rpnone; then
  rprops rpnone
  dpt 285 172; sleep 1
  shot rpnone-set
  $M press "$T" OK >&2; sleep 3; nodialogs rpnone; frame rpnone-done; savepcb rpnone; pkill -9 pcbnew; sleep 2
fi
echo done
