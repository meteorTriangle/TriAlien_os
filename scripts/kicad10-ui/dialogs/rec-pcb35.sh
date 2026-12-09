#!/bin/sh
# KiCad 10.0.8 多通道（15-H3）第二輪：Generate Multichannel Rule Areas 勾選各通道（取代／不取代既有規則區、
# 是否把封裝和規則區組成群組）、另外兩頁；Repeat Layout 從 CH1 複製到其他通道（先把 CH1 的 RV2 轉 90°）。
# 板座標 (X, Y) mm 在螢幕上約是 (420 + (X − 89.46)·5.653, 184 + (Y − 43.66)·5.653)（Zoom 1.58，rec-pcb34 before 量的）。
# 執行方式：sh runrec.sh rec-pcb35.sh ["名稱 …"]
P=pcb35
. /t/pcbdraw-lib.sh
openpcb() {
  rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/corpus/demos/$1/." /tmp/b/
  [ -n "${PATCH:-}" ] && sed -i "$PATCH" "/tmp/b/$2.kicad_pcb"
  cp "/tmp/b/$2.kicad_pcb" "/out/$P-$2-start.kicad_pcb"
  pcbnew "/tmp/b/$2.kicad_pcb" >/dev/null 2>&1 &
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
savepcb() { nodialogs "$1"; xdotool key ctrl+s; sleep 5; setup_wizard; cp "/tmp/b/$2.kicad_pcb" "/out/$P-$1.kicad_pcb"; }
B=multichannel_mixer-unrouted

bat() { awk -v x="$1" -v y="$2" 'BEGIN{printf "%d %d", 420 + (x - 89.46) * 5.653 + 0.5, 184 + (y - 43.66) * 5.653 + 0.5}'; }
bclick() { set -- $(bat "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 1; sleep 1.5; }
gendlg() { menu "Tools/Multi-Channel/Generate Placement Rule Areas"; sleep 2; dlg "$1"; }
# 對話框裡的點（相對於對話框左上角）
dpt() { set -- $(dlgpos "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1; }
# Sheets 頁第 i 列（0 = /，1 = /CH1/ …）的勾選格
row() { dpt 22 $((110 + 23 * $1)); }

if want gentabs; then
  openpcb multichannel $B
  gendlg gentabs-sheets
  dpt 167 44; sleep 1; $M tree "$T" "/out/$P-gentabs-cc.txt" >/dev/null 2>&1; shot gentabs-cc
  dpt 286 44; sleep 1; $M tree "$T" "/out/$P-gentabs-groups.txt" >/dev/null 2>&1; shot gentabs-groups
  nodialogs gentabs
  pkill -9 pcbnew; sleep 2
fi
if want genall; then
  openpcb multichannel $B
  gendlg genall-dlg
  row 1; row 2; row 3; row 4; dpt 12 445; shot genall-checked
  $M press "$T" OK >&2 || echo "press OK 失敗" >&2; sleep 5
  dlg genall-after || true; nodialogs genall
  frame genall-done; savepcb genall $B
  pkill -9 pcbnew; sleep 2
fi
if want gench1; then
  openpcb multichannel $B
  gendlg gench1-dlg
  row 1; shot gench1-checked
  $M press "$T" OK >&2 || echo "press OK 失敗" >&2; sleep 5
  dlg gench1-after || true; nodialogs gench1
  frame gench1-done; savepcb gench1 $B
  pkill -9 pcbnew; sleep 2
fi
if want gengrp; then
  openpcb multichannel $B
  gendlg gengrp-dlg
  row 1; dpt 12 445; dpt 12 476; shot gengrp-checked
  $M press "$T" OK >&2 || echo "press OK 失敗" >&2; sleep 5
  dlg gengrp-after || true; nodialogs gengrp
  frame gengrp-done; savepcb gengrp $B
  pkill -9 pcbnew; sleep 2
fi
if want rep; then
  # 先在檔案裡把 CH1 的 RV2 移 (+1, +1)（封裝裡的座標是相對的，整個封裝一起動）
  PATCH='s/(at 142.5 97.4 90)/(at 143.5 98.4 90)/' openpcb multichannel $B
  frame rep-before
  # CH1 規則區是 CH1 群組的成員：雙擊進入群組、再點規則區右下段的邊（x = 151.775）只選它
  set -- $(bat 151.775 140); xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click --repeat 2 --delay 120 1; sleep 2
  frame rep-entered
  bclick 151.775 140; sleep 1
  frame rep-area
  menu "Tools/Multi-Channel/Repeat Layout"; sleep 3
  dlg rep-dlg || true
  [ -n "$T" ] && { $M press "$T" OK >&2 || echo "press OK 失敗" >&2; sleep 6; }
  dlg rep-after || true; nodialogs rep
  frame rep-done; savepcb rep $B
  pkill -9 pcbnew; sleep 2
fi
echo done
