#!/bin/sh
# KiCad 10.0.8 DRC 標記位置（15-F2b）：KiCad 讀 drc_exclusions 時整串鍵要完全相同（含標記的 nm 座標，
# kicad-cli 實驗見 DECISIONS），所以要知道每種違規的標記位置。做法：實驗板上逐筆「Exclude this violation」
# 直到兩個分頁都空，存檔後 .kicad_pro 的 drc_exclusions 就是全部標記的鍵。
# 執行方式：sh runrec.sh rec-pcb18.sh ["名稱 …"]（實驗板放在 kdlg/mlabs/<名稱>/）
P=pcb18
. /t/pcbdraw-lib.sh

# rec-pcb18：rec-pcb17 沒錄到的實驗板（edge 的 DRC 要 30 秒以上），以及 silk、eps、dp、tie、srcA、zeps、ovr、unc、courtd。
openpath() {
  pcbnew "$1" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 8; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  xdotool key Home; sleep 3
  nodialogs open
}
openlab() { rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/out/mlabs/$1/." /tmp/b/; openpath "/tmp/b/$1.kicad_pcb"; }
openboard() { rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/corpus/demos/$1/." /tmp/b/; openpath "/tmp/b/$2.kicad_pcb"; }
again() { $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
drcopen() {
  menu "Inspect/Design Rules Checker"
  dlg "$1-open" || return 1
  dlgclick 30 45
  $M press "$T" "Run DRC" >&2; sleep "${2:-10}"
  again "$1-run"
}
# 分頁標題上的數字（$1：Violations／Unconnected Items）
tabcount() { $M tree "$T" /tmp/tree.txt >/dev/null 2>&1; sed -n "s/.*page tab '$1 (\([0-9]*\))'.*/\1/p" /tmp/tree.txt | head -1; }
# 第一列按右鍵、點選單第一項（Exclude this violation），直到分頁的數字是 0
drain() {
  for _ in $(seq 40); do
    n=$(tabcount "$1"); echo "drain $1: ${n:-?}" >&2
    [ -z "$n" ] && return 1
    [ "$n" -eq 0 ] && return 0
    k=$n; [ "$k" -gt 12 ] && k=12
    for _ in $(seq "$k"); do
      set -- "$1" $(dlgpos 200 121)
      xdotool mousemove "$2" "$3" click 3; sleep 0.8
      xdotool mousemove $(($2 + 60)) $(($3 + 16)) click 1; sleep 1.2
    done
  done
}
savepro() {
  nodialogs "$1"
  W=$(xdotool search --name " — PCB Editor" | head -1); xdotool windowactivate --sync "$W"; sleep 1
  xdotool key ctrl+s; sleep 4; setup_wizard
  cp /tmp/b/*.kicad_pro "/out/$P-$1.kicad_pro" 2>/dev/null
}
waitwin() { for _ in $(seq 20); do w=$(xdotool search --name "^$1\$" 2>/dev/null | head -1); [ -n "$w" ] && { echo "$w"; return 0; }; sleep 0.5; done; return 1; }
exp() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
  shift
  eval "$1"
  nodialogs "$name"
  pkill -9 pcbnew; sleep 2
}
allmarkers() {
  drcopen "m-$1" "${2:-10}" || return
  drain Violations
  dlgclick 233 85; sleep 1.5
  drain "Unconnected Items"
  again "m-$1-done"
  dlgclick 554 491; sleep 2
  savepro "m-$1"
}

exp medge 'openlab edge; allmarkers edge 45'
for b in silk eps dp tie srcA zeps ovr unc courtd; do
  exp "m$b" "openlab $b; allmarkers $b 20"
done

ls -la /out/pcb18-* >&2
