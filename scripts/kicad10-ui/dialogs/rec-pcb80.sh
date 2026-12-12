#!/bin/sh
# KiCad 10.0.8：時域調校（16-M1）。routedemo `rules tune tprof`：調校設定檔 FAST（F.Cu 70 ps/cm、B.Cu 60 ps/cm、過孔 10 ps/cm）
# 指定給 Default 類別；L3 有兩個過孔。看網路檢查器的 Show Time Domain Details、選取走線時的訊息面板、按 7 調校時的提示與
# Tuning Pattern Properties 的 Target Delay、存檔的 tuning pattern、DRC 的延遲規則（PREP 寫 .kicad_dru）。
# 執行方式：sh runrec.sh rec-pcb80.sh ["名稱 …"]
P=pcb80
. /t/pcbdraw-lib.sh
DRU='(version 1)
(rule l1len (condition "A.NetName == '"'L1'"'") (constraint length (min 25mm)))
(rule l2dly (condition "A.NetName == '"'L2'"'") (constraint length (min 2000ps)))
(rule l3dly (condition "A.NetName == '"'L3'"'") (constraint length (max 100ps)))
(rule kskew (condition "A.inDiffPair('"'K_*'"')") (constraint skew (max 0.1ps)))
(rule mskew (condition "A.inDiffPair('"'M_*'"')") (constraint skew (max 0.5mm)))'
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null${DRUON:+; printf '%s\n' \"\$DRU\" > \"/tmp/cu/\$name/closeup.kicad_dru\"}"; }
typ() { xdotool type --delay 80 "$1"; sleep 0.8; }
tc() { move "$1" $(awk -v y="$2" 'BEGIN{print y - 0.5}'); move "$1" "$2"; click "$1" "$2"; }
gearset() {
  xdotool mousemove 1112 663 click 1; sleep 1.5
  $M popup "gear" /tmp/gear.md >/dev/null 2>&1
  line=$(grep -- "- [☐☑] $1\$" /tmp/gear.md | head -1)
  cur=off; echo "$line" | grep -q "☑" && cur=on
  if [ "$cur" = "$2" ]; then xdotool key Escape; sleep 1; return 0; fi
  $M popupdo "$1" >&2 || echo "popupdo 失敗：$1" >&2; sleep 3
}
# 網路檢查器的報告（CSV）
report() {
  xdotool mousemove 1112 663 click 1; sleep 1.5
  $M popupdo "Save Net Inspector Report..." >&2
  w=$(waitwin "Save Net Inspector Report File") || { echo "$1: 沒有存檔對話框" >&2; return 0; }
  sleep 1; shot "$1-dlg"; xdotool windowactivate --sync "$w"; sleep 0.5
  xdotool mousemove 728 94 click 1; sleep 0.5; xdotool key ctrl+a; xdotool type --delay 30 "/out/$P-$1.csv"; sleep 0.5; xdotool key Return; sleep 3; nodialogs "$1"
}
waitwin() { for _ in $(seq 30); do w=$(xdotool search --name "^$1\$" 2>/dev/null | head -1); [ -n "$w" ] && { echo "$w"; return 0; }; sleep 0.5; done; return 1; }
inspector() { menu "View/Panels/Net Inspector"; sleep 4; }

# 延遲目標：Ctrl+L 之後點 Target Delay 的 radio、再點它的欄位才打得進去（radio 會拿走焦點）
td() { key ctrl+l; dlg "$name-dlg" || return 0; dlgclick 310 83; dlgclick "$2" 85; typ "$1"; $M tree "$T" "/out/$P-$name-set.txt" >/dev/null 2>&1; shot "$name-set"; key Return; }

board rules tune tprof
# 網路檢查器：時域（報告），再切回長度（報告）
run ni "inspector; gearset 'Show Time Domain Details' on; frame ni-td; report ni-td; gearset 'Show Time Domain Details' off; frame ni-len; report ni-len"
# 按 7：目標延遲 200（L1 是 140 ps）、120（比較短）
run t7 "move 95 94; key 7; frame t7-hover; td 200 519; tc 95 94; frame t7-click; glide 95 94 110 94; frame t7-mid; click 110 94; frame t7-done; key Escape; key Escape; click 97 94; frame t7-sel; key Escape"
run t7s "move 95 94; key 7; td 120 519; tc 95 94; glide 95 94 110 94; frame t7s-mid; click 110 94; key Escape; key Escape"
# 差分對 K（141.59 ps）目標 160；偏移 M（M_N 短 7 ps）目標 0
run k8 "move 95 106.775; key 8; td 160 519; tc 95 106.775; glide 95 106.775 110 106.775; frame k8-mid; click 110 106.775; frame k8-done; key Escape; key Escape"
run m9 "move 95 110.725; key 9; td 0 534; tc 95 110.725; glide 95 110.725 108 110.725; frame m9-mid; click 108 110.725; frame m9-done; key Escape; key Escape"
board rules tune tprof tpvia
run niv "inspector; gearset 'Show Time Domain Details' on; frame niv-td; report niv-td; gearset 'Show Time Domain Details' off"
echo finished
