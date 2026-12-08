#!/bin/sh
# KiCad 10.0.8 DRC 對話框的檔案輸出（15-F2b）：排除後存檔的 .kicad_pro（drc_exclusions 的格式與註解）、
# 「Change severity…」「Ignore all…」寫進 rule_severities 的內容、Save… 的報告（.rpt／.json）、
# Delete Marker／Delete All Markers 的效果、Edit violation severities… 與 Edit ignored tests 開的對話框。
# 執行方式：sh runrec.sh rec-pcb16.sh ["名稱 …"]
P=pcb16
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
drcopen() {
  menu "Inspect/Design Rules Checker"
  dlg "$1-open" || return 1
  dlgclick 30 45
  $M press "$T" "Run DRC" >&2; sleep "${2:-10}"
  again "$1-run"
}
# 第一列違規上按右鍵、選選單項目
rowmenu() {
  set -- "$1" $(dlgpos 200 "${2:-121}"); xdotool mousemove "$2" "$3" click 1; sleep 1; xdotool click 3; sleep 1.5
  $M popupdo "$1" >&2 || true; sleep 2.5
}
# 對話框以外新開的視窗（排除 PCB Editor 與 DRC 本身）
otherwin() { $M list 2>/dev/null | sed -n "s/^[a-z]* | //p" | grep -v -- " — PCB Editor$" | grep -v "^Design Rules Checker$" | grep -v '^$' | head -1; }
savepro() {
  nodialogs "$1"
  W=$(xdotool search --name " — PCB Editor" | head -1); xdotool windowactivate --sync "$W"; sleep 1
  xdotool key ctrl+s; sleep 4; setup_wizard
  cp /tmp/b/*.kicad_pro "/out/$P-$1.kicad_pro" 2>/dev/null
  cp /tmp/b/*.kicad_prl "/out/$P-$1.kicad_prl" 2>/dev/null
  ls -la /tmp/b >&2
}
exp() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
  openboard "$2" "$3"
  eval "$4"
  nodialogs "$name"
  pkill -9 pcbnew; sleep 2
}

# 1. 排除兩筆（一筆有註解）後存檔
exp exsave microwave microwave '
  drcopen exsave 10
  rowmenu "Exclude with comment..."
  T2=$(otherwin); echo "exsave comment: $T2" >&2
  if [ -n "$T2" ]; then xdotool type --delay 60 "reviewed ok"; sleep 0.5; xdotool key Return; sleep 2; fi
  rowmenu "Exclude this violation"
  again exsave-after
  dlgclick 554 491; sleep 2
  savepro exsave
'

# 2. 改嚴重度與全部忽略，存檔
exp sev microwave microwave '
  drcopen sev 10
  rowmenu "Change severity to Warning for all '"'"'Items shorting two nets'"'"' violations"
  again sev-warning
  rowmenu "Ignore all '"'"'Clearance violation'"'"' violations"
  again sev-ignore
  dlgclick 594 85; sleep 1.5; again sev-ignored-tab
  dlgclick 554 491; sleep 2
  savepro sev
'

# 3. Save… 報告（.rpt 與 .json）
exp rpt microwave microwave '
  drcopen rpt 10
  dlgclick 653 447; sleep 3
  T2=$(otherwin); echo "rpt dialog: $T2" >&2
  if [ -n "$T2" ]; then
    $M tree "$T2" "/out/$P-rpt-dialog.txt" >/dev/null 2>&1; shot rpt-dialog
    xdotool key ctrl+a; xdotool type --delay 30 "/out/pcb16-report.rpt"; sleep 0.5; xdotool key Return; sleep 3
    T3=$(otherwin); [ -n "$T3" ] && { echo "after rpt: $T3" >&2; shot rpt-after; xdotool key Return; sleep 2; }
  fi
  dlgclick 653 447; sleep 3
  T2=$(otherwin)
  if [ -n "$T2" ]; then
    xdotool key ctrl+a; xdotool type --delay 30 "/out/pcb16-report.json"; sleep 0.5; xdotool key Return; sleep 3
    T3=$(otherwin); [ -n "$T3" ] && { echo "after json: $T3" >&2; shot json-after; xdotool key Return; sleep 2; }
  fi
  again rpt-done
'

# 4. Delete Marker／Delete All Markers
exp del microwave microwave '
  drcopen del 10
  set -- $(dlgpos 200 121); xdotool mousemove "$1" "$2" click 1; sleep 1.5
  again del-selected
  dlgclick 79 491; sleep 2; again del-one
  dlgclick 229 491; sleep 2; again del-all
  dlgclick 554 491; sleep 2; shot del-closed
'

# 5. Edit violation severities… 與 Edit ignored tests
exp edit microwave microwave '
  drcopen edit 10
  rowmenu "Edit violation severities..."
  T2=$(otherwin); echo "edit sev: $T2" >&2
  if [ -n "$T2" ]; then $M tree "$T2" "/out/$P-edit-sev.txt" >/dev/null 2>&1; shot edit-sev; xdotool key Escape; sleep 2; fi
  dlgclick 594 85; sleep 1.5
  again edit-ignored
  dlgclick 74 400; sleep 3
  T2=$(otherwin); echo "edit ignored: $T2" >&2
  if [ -n "$T2" ]; then shot edit-ignored-open; xdotool key Escape; sleep 2; fi
'

ls -la /out/pcb16-* >&2
