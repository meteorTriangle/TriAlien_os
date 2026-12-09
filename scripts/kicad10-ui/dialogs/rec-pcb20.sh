#!/bin/sh
# KiCad 10.0.8 Board Setup（15-G）：每頁改一兩個值、按 OK、存檔，看 KiCad 寫進 .kicad_pcb／.kicad_pro／.kicad_dru 的是什麼。
# 實驗板：mlabs/silk（兩層）。先存一份沒有改的（base），其餘與它比對。另補 rec-pcb19 漏掉的 Length-tuning Patterns 頁。
# 執行方式：sh runrec.sh rec-pcb20.sh ["名稱 …"]
P=pcb20
. /t/pcbdraw-lib.sh
openlab() {
  rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/out/mlabs/$1/." /tmp/b/
  pcbnew "/tmp/b/$1.kicad_pcb" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 6; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  nodialogs open
}
# 對話框目前的位置（頁面切換時會長大、移動）
refresh() { $M tree "$T" /tmp/dlg.txt >/dev/null 2>&1; DLGTXT=/tmp/dlg.txt; }
again() { $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
# 頁面樹的列（相對於對話框左上角，rec-pcb19）
page() {
  case $1 in
    layers) y=53;; physical) y=74;; finish) y=95;; mask) y=116;; hatch) y=137;; defaults) y=179;; formatting) y=200;;
    textvars) y=221;; constraints) y=263;; predefined) y=284;; teardrops) y=305;; tuning) y=326;; profiles) y=347;;
    netclasses) y=368;; compclasses) y=389;; custom) y=410;; severity) y=431;; embedded) y=473;;
  esac
  refresh; dlgclick 100 "$y"; sleep 1.5; refresh
}
st() { $M settext "Board Setup" "$1" "$2" >&2 || echo "settext 失敗：$1" >&2; sleep 0.4; }
sto() { $M settextof "Board Setup" "$1" "$2" >&2 || echo "settextof 失敗：$1" >&2; sleep 0.4; }
ch() { $M choose "Board Setup" "$1" "$2" >&2 || echo "choose 失敗：$1" >&2; sleep 0.6; }
cha() { $M chooseafter "Board Setup" "$1" "$2" >&2 || echo "chooseafter 失敗：$1" >&2; sleep 0.6; }
pr() { $M press "Board Setup" "$1" >&2 || echo "press 失敗：$1" >&2; sleep 0.6; }
savepro() {
  nodialogs "$1"
  W=$(xdotool search --name " — PCB Editor" | head -1); xdotool windowactivate --sync "$W"; sleep 1
  xdotool key ctrl+s; sleep 4; setup_wizard
  for f in /tmp/b/*.kicad_pcb /tmp/b/*.kicad_pro /tmp/b/*.kicad_dru; do [ -f "$f" ] && cp "$f" "/out/$P-$1.${f##*.}"; done
}
exp() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
  shift
  openlab silk
  menu "File/Board Setup..."
  if dlg "$name-open"; then
    eval "$1"
    again "$name-set"
    pr OK; sleep 2
    savepro "$name"
  fi
  nodialogs "$name"
  pkill -9 pcbnew; sleep 2
}

exp base ':'
exp mask 'page mask
  st "Solder mask expansion:" 0.05
  st "Solder mask minimum web width:" 0.1
  st "Solder mask to copper clearance:" 0.02
  pr "Allow bridged solder mask apertures between pads within footprints"
  pr Back
  st "Solder paste clearance:" -0.03'
exp finish 'page finish
  pr "Plated board edge"
  ch "Copper finish:" ENIG
  ch "Edge card connectors:" "Yes, bevelled"'
# 格子：點 F.Cu 的 Offset X，輸入 0.5，Enter
exp hatch 'page hatch
  dlgclick 450 97; xdotool type --delay 60 "0.5"; xdotool key Return; sleep 1'
exp layers 'page layers
  sto "B.Cu" "BOTTOM"
  cha "F.Cu" "power plane"'
exp physical 'page physical
  pr "Impedance controlled"
  again physical-before'
exp constraints 'page constraints
  st "Minimum clearance:" 0.2
  st "Minimum track width:" 0.15
  st "Maximum allowed deviation:" 0.004
  pr "Allow fillets/chamfers outside zone outline"'
exp formatting 'page formatting
  st "Dash length:" 10
  st "Gap length:" 4
  pr "Apply board defaults to footprint text"'
exp defaults 'page defaults
  ch "Units:" Millimeters
  st "Arrow length:" 1.5
  pr "Suppress trailing zeroes"'
exp teardrops 'page teardrops
  st "Best length (L):" 40
  st "Maximum length (L):" 1.5
  pr "Curved edges"'
# 格子的 + 按鈕在對話框底部：先截圖，再按 +、打字
exp predefined 'page predefined
  again predefined-before
  set -- $(sed -n "s/.*# frame .* \([0-9]*\)x\([0-9]*\) @.*/\1 \2/p" /tmp/dlg.txt)
  dlgclick 237 $(($2 - 69)); sleep 1; xdotool type --delay 60 "0.3"; xdotool key Return; sleep 1'
exp textvars 'page textvars
  set -- $(sed -n "s/.*# frame .* \([0-9]*\)x\([0-9]*\) @.*/\1 \2/p" /tmp/dlg.txt)
  dlgclick 237 $(($2 - 69)); sleep 1; xdotool type --delay 60 "MYVAR"; xdotool key Tab; sleep 0.5; xdotool type --delay 60 "hello"; xdotool key Return; sleep 1'
exp custom 'page custom
  again custom-before
  set -- $(sed -n "s/.*# frame .* \([0-9]*\)x\([0-9]*\) @.*/\1 \2/p" /tmp/dlg.txt)
  dlgclick 400 120; xdotool key ctrl+End; sleep 0.3
  xdotool type --delay 40 "(rule w (constraint track_width (min 0.2mm)))"; xdotool key Return; sleep 0.5
  pr "Check rule syntax" 2>/dev/null; again custom-typed'
exp tuning 'page tuning; again tuning-page
  page profiles; again profiles-page
  page compclasses; again compclasses-page
  page embedded; again embedded-page'

ls -la /out/pcb20-* >&2
