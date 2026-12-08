#!/bin/sh
# KiCad 10.0.8 DRC 對話框補拍（15-F2，接 rec-pcb14：雙擊違規會關掉對話框，之後的截圖都落空）：各分頁、齒輪選單、
# Show 篩選、Exclude with comment 對話框、關閉後用 Next Marker 找到標記再以滾輪放大的近照。
# 執行方式：sh runrec.sh rec-pcb15.sh ["名稱 …"]
P=pcb15
. /t/pcbdraw-lib.sh

openboard() {
  rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/corpus/demos/$1/." /tmp/b/
  pcbnew "/tmp/b/$2.kicad_pcb" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 8; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  xdotool key Home; sleep 3
  nodialogs open
}
again() { $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
popup() { $M popup "Design Rules Checker" "/out/$P-$1.md" "$2" >&2 || $M popup "PCB Editor" "/out/$P-$1.md" "$2" >&2; }
drcopen() {
  menu "Inspect/Design Rules Checker"
  dlg "$1-open" || return 1
  dlgclick 30 45
  $M press "$T" "Run DRC" >&2; sleep "${2:-10}"
  again "$1-run"
}
exp() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
  openboard "$2" "$3"
  eval "$4"
  nodialogs "$name"
  pkill -9 pcbnew; sleep 2
}
# 滾輪放大（游標所在處為中心）
wheel() { xdotool mousemove "$1" "$2"; sleep 0.5; for _ in $(seq "$3"); do xdotool click 4; sleep 0.4; done; sleep 2; }

exp tabs microwave microwave '
  drcopen tabs 10
  dlgclick 233 85; sleep 1.5; again tabs-unconnected
  dlgclick 424 85; sleep 1.5; again tabs-parity
  dlgclick 594 85; sleep 1.5; again tabs-ignored
  dlgclick 79 85; sleep 1.5
  dlgclick 75 446; sleep 1.5; again tabs-show-all
  dlgclick 75 446; sleep 1; dlgclick 165 446; sleep 1.5; again tabs-no-errors
  dlgclick 165 446; sleep 1; dlgclick 298 446; sleep 1.5; again tabs-no-warnings
  dlgclick 298 446; sleep 1
  dlgclick 689 43; sleep 1.5; shot tabs-gear; popup tabs-gear "DRC 對話框右上角齒輪按鈕的選單。"; xdotool key Escape; sleep 1
'

exp excl microwave microwave '
  drcopen excl 10
  set -- $(dlgpos 200 121); xdotool mousemove "$1" "$2" click 1; sleep 1; xdotool click 3; sleep 1.5
  $M popupdo "Exclude with comment..." >&2 || true; sleep 2.5
  T2=$($M list 2>/dev/null | sed -n "s/^[a-z]* | //p" | grep -v -- " — PCB Editor$" | grep -v "^Design Rules Checker$" | head -1)
  echo "excl dialog: $T2" >&2
  if [ -n "$T2" ]; then $M tree "$T2" "/out/$P-excl-comment.txt" >/dev/null 2>&1; shot excl-comment; xdotool type --delay 60 "reviewed"; sleep 0.5; shot excl-comment-typed; xdotool key Return; sleep 2; fi
  again excl-after
  dlgclick 490 446; sleep 1.5; again excl-show
  # Close 鈕（對話框座標 512,474 85x34）
  dlgclick 554 491; sleep 2; shot excl-closed
  nodialogs excl
  menu "Inspect/Next Marker"; sleep 2; shot excl-next
  wheel 730 497 8; shot excl-zoom
  menu "Inspect/Next Marker"; sleep 2; shot excl-next2
  wheel 730 497 3; shot excl-zoom2
'

ls -la /out/pcb15-* >&2
