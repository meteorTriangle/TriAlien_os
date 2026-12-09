#!/bin/sh
# KiCad 10.0.8 Board Setup（15-G）補錄：rec-pcb20 看到「頁面沒打開就不寫」的現象（Board Finish 改了沒存、
# Zone Hatch Offsets 存出 stackup），這裡分開測只打開頁面、改疊層層數與介電層厚度、Board Finish、
# 錫膏的百分比、預先定義尺寸只打開、網路類別與指派，以及重開存過的板子時各欄位的顯示。
# 執行方式：sh runrec.sh rec-pcb21.sh ["名稱 …"]
P=pcb21
. /t/pcbdraw-lib.sh
# $1：mlabs 的實驗板；$2：有給時用 /out/$2.kicad_pcb／.kicad_pro 換掉板子與專案（重開存過的檔）
openlab() {
  rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/out/mlabs/$1/." /tmp/b/
  if [ -n "${2:-}" ]; then cp "/out/$2.kicad_pcb" "/tmp/b/$1.kicad_pcb"; cp "/out/$2.kicad_pro" "/tmp/b/$1.kicad_pro"; fi
  pcbnew "/tmp/b/$1.kicad_pcb" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 6; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  nodialogs open
}
refresh() { $M tree "$T" /tmp/dlg.txt >/dev/null 2>&1; DLGTXT=/tmp/dlg.txt; }
again() { $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
page() {
  case $1 in
    layers) y=53;; physical) y=74;; finish) y=95;; mask) y=116;; hatch) y=137;; defaults) y=179;; formatting) y=200;;
    textvars) y=221;; constraints) y=263;; predefined) y=284;; teardrops) y=305;; tuning) y=326;; profiles) y=347;;
    netclasses) y=368;; compclasses) y=389;; custom) y=410;; severity) y=431;; embedded) y=473;;
  esac
  refresh; dlgclick 100 "$y"; sleep 1.5; refresh
}
# 頁面上第 N 個 24×24 的圖示按鈕（+、↑、↓、垃圾桶…；樹狀圖裡是沒有名字的 panel），座標相對於對話框
small() { sed -n 's/^ *panel @\([0-9]*\),\([0-9]*\) 24x24$/\1 \2/p' /tmp/dlg.txt | sed -n "${1}p"; }
smallclick() { set -- $(small "$1"); [ -n "${1:-}" ] || { echo "沒有第 N 個小按鈕" >&2; return 1; }; dlgclick $(($1 + 12)) $(($2 + 12)); }
st() { $M settext "Board Setup" "$1" "$2" >&2 || echo "settext 失敗：$1" >&2; sleep 0.4; }
sto() { $M settextof "Board Setup" "$1" "$2" >&2 || echo "settextof 失敗：$1" >&2; sleep 0.4; }
ch() { $M choose "Board Setup" "$1" "$2" >&2 || echo "choose 失敗：$1" >&2; sleep 0.6; }
pr() { $M press "Board Setup" "$1" >&2 || echo "press 失敗：$1" >&2; sleep 0.6; }
# OK 之後可能跳出的確認視窗（減少銅層時）：截圖後按 Enter
confirm() {
  sleep 1.5
  C=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — PCB Editor$' | grep -v '^Board Setup$' | grep -v '^$' | head -1)
  if [ -n "$C" ]; then echo "確認視窗：$C" >&2; $M tree "$C" "/out/$P-$1-confirm.txt" >/dev/null 2>&1; shot "$1-confirm"; xdotool key Return; sleep 2; fi
}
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
  openlab silk ${2:-}
  menu "File/Board Setup..."
  if dlg "$name-open"; then
    eval "$1"
    again "$name-set"
    pr OK; confirm "$name"
    savepro "$name"
  fi
  nodialogs "$name"
  pkill -9 pcbnew; sleep 2
}

# 只打開頁面、不改任何值
exp physonly 'page physical'
exp hatchonly 'page hatch'
exp predefonly 'page predefined'
exp finishonly 'page finish'
# 先開 Physical Stackup 再改 Board Finish
exp finish2 'page physical; page finish
  pr "Plated board edge"
  ch "Copper finish:" ENIG
  ch "Edge card connectors:" "Yes, bevelled"'
# 銅層 2 → 4、2 → 6（看預設的介電層、層的編號與名稱）
exp cu4 'page physical
  ch "Copper layers:" 4; sleep 1.5; again cu4-after
  page layers; again cu4-layers'
exp cu6 'page physical
  ch "Copper layers:" 6; sleep 1.5; again cu6-after'
# 介電層厚度 1.51 → 1.2，看 Board thickness 與 (general (thickness))
exp diel 'page physical
  sto "1.51 mm" "1.2"; xdotool key Tab; sleep 1; again diel-after'
# 錫膏間隙的百分比寫法
exp pastepct 'page mask
  st "Solder paste clearance:" "-5%"'
exp pastemix 'page mask
  st "Solder paste clearance:" "-0.02mm + -4%"'
# 網路類別：+ 加一列、名稱 HV、Clearance 0.5；指派：+ 加一列、樣式 /HV*
exp netclass 'page netclasses; again netclass-before
  smallclick 1; xdotool type --delay 60 "HV"; xdotool key Tab; sleep 0.5; xdotool type --delay 60 "0.5"; xdotool key Return; sleep 1
  again netclass-row; refresh
  N=$(sed -n "s/^ *panel @\([0-9]*\),\([0-9]*\) 24x24$/x/p" /tmp/dlg.txt | wc -l)
  smallclick $((N - 1)); xdotool type --delay 60 "/HV*"; xdotool key Return; sleep 1'
# 重開存過的板子（rec-pcb20 的 mask、teardrops、predefined、textvars），看各欄位怎麼顯示
exp reopenmask 'page mask' pcb20-mask
exp reopenpre 'page predefined' pcb20-predefined
exp reopentv 'page textvars' pcb20-textvars
exp reopencu4 'page physical' pcb21-cu4

ls -la /out/pcb21-* >&2
