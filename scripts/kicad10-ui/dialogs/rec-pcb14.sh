#!/bin/sh
# KiCad 10.0.8 DRC 對話框的互動（15-F2，接 rec-pcb13）：點違規與項目時畫布的反應、右鍵選單、各分頁、齒輪選單、
# Show 篩選、排除、畫布上標記的近照（Inspect › Next Marker 後放大）。座標取自 rec-pcb13 的控制項樹（對話框 712×540）。
# 執行方式：sh runrec.sh rec-pcb14.sh ["名稱 …"]
P=pcb14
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
# DRC 對話框開好並跑完（DLGTXT 指向開啟時的樹）
drcopen() {
  menu "Inspect/Design Rules Checker"
  dlg "$1-open" || return 1
  # 不重新填充（與 kicad-cli 相同）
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

# microwave：點第一筆違規、點它的第二個項目、右鍵選單、雙擊；Show 篩選；分頁；齒輪
exp mw microwave microwave '
  drcopen mw 10
  dlgclick 200 121; sleep 2; again mw-click-violation
  dlgclick 200 167; sleep 2; again mw-click-item
  dlgclick 200 121; sleep 1; set -- $(dlgpos 200 121); xdotool mousemove "$1" "$2" click 3; sleep 1.5; shot mw-rmenu; popup mw-rmenu "DRC 對話框 Violations 分頁，在第一筆違規（Items shorting two nets）上按右鍵的選單。"; key Escape
  set -- $(dlgpos 200 167); xdotool mousemove "$1" "$2" click 3; sleep 1.5; shot mw-rmenu-item; popup mw-rmenu-item "DRC 對話框，在違規的項目列（Pad 1）上按右鍵的選單。"; key Escape
  set -- $(dlgpos 200 121); xdotool mousemove "$1" "$2" click --repeat 2 --delay 120 1; sleep 2; again mw-dclick
  dlgclick 75 446; sleep 1; again mw-show-all
  dlgclick 75 446; sleep 0.5; dlgclick 165 446; sleep 1; again mw-no-errors
  dlgclick 165 446; sleep 0.5; dlgclick 298 446; sleep 1; again mw-no-warnings
  dlgclick 298 446; sleep 1
  dlgclick 233 85; sleep 1; again mw-tab-unconnected
  dlgclick 424 85; sleep 1; again mw-tab-parity
  dlgclick 594 85; sleep 1; again mw-tab-ignored
  dlgclick 79 85; sleep 1
  dlgclick 689 43; sleep 1.5; shot mw-gear; popup mw-gear "DRC 對話框右上角齒輪按鈕的選單。"; key Escape
'

# microwave：排除第一筆（右鍵選單第一項之後的對話框）、Exclusions 勾選後的清單、關閉後標記近照
exp ex microwave microwave '
  drcopen ex 10
  set -- $(dlgpos 200 121); xdotool mousemove "$1" "$2" click 1; sleep 1; xdotool click 3; sleep 1.5
  $M popupdo "Exclude this violation" >&2 || true; sleep 2
  T2=$($M list 2>/dev/null | sed -n "s/^[a-z]* | //p" | grep -v -- " — PCB Editor$" | grep -v "^Design Rules Checker$" | head -1)
  if [ -n "$T2" ]; then $M tree "$T2" "/out/$P-ex-exclude-dlg.txt" >/dev/null 2>&1; shot ex-exclude-dlg; xdotool key Escape; sleep 1; fi
  again ex-after-exclude
  dlgclick 490 446; sleep 1; again ex-show-exclusions
  $M press "$T" "Close" >&2; sleep 2
  menu "Inspect/Next Marker"; sleep 2; shot ex-next-marker
  for i in 1 2 3 4 5 6; do xdotool key F1; sleep 0.8; done; sleep 2; shot ex-marker-zoom
  W=$(xdotool search --name " — PCB Editor" | head -1); xdotool mousemove 730 480; sleep 2; shot ex-marker-hover
  menu "Inspect/Next Marker"; sleep 2; shot ex-next-marker2
'

# 未佈線的 multichannel：Unconnected Items 分頁、點一筆
exp unr multichannel multichannel_mixer-unrouted '
  drcopen unr 15
  dlgclick 249 85; sleep 1; again unr-tab-unconnected
  dlgclick 200 121; sleep 2; again unr-click
  dlgclick 618 85; sleep 1; again unr-tab-ignored
'

ls -la /out/pcb14-* >&2
