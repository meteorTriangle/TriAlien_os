#!/bin/sh
# KiCad 10.0.8 多通道（15-H3）第一輪：範例 multichannel_mixer-unrouted 板上 Tools › Multi-Channel 的
# Repeat Layout（沒有選取時）與 Generate Placement Rule Areas（對話框、按 OK 後存檔）。
# 執行方式：sh runrec.sh rec-pcb34.sh ["名稱 …"]
P=pcb34
. /t/pcbdraw-lib.sh
openpcb() {
  rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/corpus/demos/$1/." /tmp/b/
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

if want repnone; then
  openpcb multichannel $B
  frame before
  menu "Tools/Multi-Channel/Repeat Layout"; sleep 2
  dlg repnone-dlg || true
  shot repnone-after
  nodialogs repnone
  pkill -9 pcbnew; sleep 2
fi
if want gen; then
  openpcb multichannel $B
  menu "Tools/Multi-Channel/Generate Placement Rule Areas"; sleep 2
  dlg gen-dlg
  $M press "$T" OK >&2 || echo "press OK 失敗" >&2; sleep 4
  dlg gen-after || true
  nodialogs gen
  frame gen-done
  savepcb gen $B
  pkill -9 pcbnew; sleep 2
fi
echo done
