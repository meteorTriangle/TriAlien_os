#!/bin/sh
# KiCad 10.0.8 DRC 標記位置（15-F2b）：KiCad 讀 drc_exclusions 時整串鍵要完全相同（含標記的 nm 座標，
# kicad-cli 實驗見 DECISIONS），所以要知道每種違規的標記位置。做法：實驗板上逐筆「Exclude this violation」
# 直到兩個分頁都空，存檔後 .kicad_pro 的 drc_exclusions 就是全部標記的鍵。
# 另補 rec-pcb16 沒拍到的：Save… 報告、Ignore all、排除後的右鍵選單、只顯示 Exclusions 的篩選。
# 執行方式：sh runrec.sh rec-pcb17.sh ["名稱 …"]（實驗板放在 kdlg/mlabs/<名稱>/）
P=pcb17
. /t/pcbdraw-lib.sh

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

for b in short dangle edge annular court nn zsh; do
  exp "m$b" "openlab $b; allmarkers $b"
done
exp mmw 'openboard microwave microwave; allmarkers mw'

# Save… 報告（.rpt，再存一次 .json）
exp rpt 'openboard microwave microwave
  drcopen rpt 10
  dlgclick 653 447
  if w=$(waitwin "Save Report File"); then
    sleep 2; $M tree "Save Report File" "/out/$P-rpt-dialog.txt" >/dev/null 2>&1; shot rpt-dialog
    xdotool type --delay 30 "/out/pcb17-report"; sleep 0.5; xdotool key Return; sleep 3; shot rpt-saved
  fi
  dlgclick 653 447
  if w=$(waitwin "Save Report File"); then
    sleep 2; xdotool key ctrl+a; xdotool type --delay 30 "/out/pcb17-report.json"; sleep 0.5; xdotool key Return; sleep 3; shot json-saved
  fi
  again rpt-done
'

# Ignore all：第一列（Items shorting two nets）
exp ign 'openboard microwave microwave
  drcopen ign 10
  set -- $(dlgpos 200 121); xdotool mousemove "$1" "$2" click 1; sleep 1; xdotool click 3; sleep 1.5
  $M popupdo "Ignore all '"'"'Items shorting two nets'"'"' violations" >&2 || true; sleep 3
  again ign-after
  dlgclick 594 85; sleep 1.5; again ign-tab
  dlgclick 554 491; sleep 2
  savepro ign
'

# 排除後：只勾 Exclusions 的清單、排除項目的右鍵選單
exp exm 'openboard microwave microwave
  drcopen exm 10
  set -- $(dlgpos 200 121); xdotool mousemove "$1" "$2" click 3; sleep 0.8; xdotool mousemove $(($1 + 60)) $(($2 + 16)) click 1; sleep 1.5
  dlgclick 165 446; sleep 1; dlgclick 298 446; sleep 1; dlgclick 490 446; sleep 1.5
  again exm-only
  set -- $(dlgpos 200 121); xdotool mousemove "$1" "$2" click 1; sleep 1; xdotool click 3; sleep 1.5; shot exm-menu
  $M popup "Design Rules Checker" "/out/$P-exm-menu.md" "DRC 對話框只勾 Exclusions 時，在已排除的違規上按右鍵的選單。" >&2 || $M popup "PCB Editor" "/out/$P-exm-menu.md" "排除的違規右鍵選單" >&2
  xdotool key Escape; sleep 1
  set -- $(dlgpos 200 167); xdotool mousemove "$1" "$2" click 1; sleep 1.5; again exm-item
'

ls -la /out/pcb17-* >&2
