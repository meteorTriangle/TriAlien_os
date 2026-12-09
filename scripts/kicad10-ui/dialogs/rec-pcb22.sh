#!/bin/sh
# KiCad 10.0.8 淚滴（15-G2）：在範例板上用 Edit › Edit Teardrops... 產生淚滴、存檔，當作淚滴多邊形的答案。
# 預設值（PTH／SMD／過孔）、指定值加 Curved edges、加上 Track to track；royalblue 先移除全部再重新產生（和原檔比對）。
# 執行方式：sh runrec.sh rec-pcb22.sh ["名稱 …"]
P=pcb22
. /t/pcbdraw-lib.sh
T="Set Teardrops"
openpath() {
  pcbnew "$1" >/dev/null 2>&1 &
  for _ in $(seq 120); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 10; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  nodialogs open
}
openboard() { rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/corpus/demos/$1/." /tmp/b/; openpath "/tmp/b/$2.kicad_pcb"; }
again() { $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
pt() { $M press "$T" "$1" >&2 || echo "press 失敗：$1" >&2; sleep 0.8; }
# 三態的勾選框：按到變成 [checked] 為止
checkon() {
  for _ in 1 2 3; do
    $M tree "$T" /tmp/td.txt >/dev/null 2>&1
    grep -q "check box '$1' \[checked" /tmp/td.txt && return 0
    pt "$1"
  done
  echo "勾不起來：$1" >&2
}
# $1 名稱 $2 範例目錄 $3 檔名 $4 動作
td() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
  openboard "$2" "$3"
  menu "Edit/Edit Teardrops..."
  if dlg "$name-open"; then
    eval "$4"
    again "$name-set"
    t0=$(date +%s)
    pt "Apply and Close"
    # 等對話框關掉（大板子產生淚滴要一點時間）
    for _ in $(seq 120); do $M list 2>/dev/null | grep -q "| $T\$" || break; sleep 1; done
    echo "$name: 產生淚滴 $(( $(date +%s) - t0 )) 秒" >&2
    sleep 3; nodialogs "$name"
    W=$(xdotool search --name " — PCB Editor" | head -1); xdotool windowactivate --sync "$W"; sleep 1
    xdotool key ctrl+s; sleep 6; setup_wizard; nodialogs "$name-save"
    cp "/tmp/b/$3.kicad_pcb" "/out/$P-$name.kicad_pcb"
    shot "$name-done"
  fi
  nodialogs "$name"
  pkill -9 pcbnew; sleep 2
}

# 預設值（PTH、SMD、過孔；依焊盤形狀用 Board Setup 的預設）
td pic-def pic_programmer pic_programmer ':'
td ecc83-def ecc83 ecc83-pp ':'
td interf-def interf_u interf_u ':'
td stick-def stickhub StickHub ':'
td multi-def multichannel multichannel_mixer ':'
td cm5-def cm5_minima CM5_MINIMA_3 ':'
td coldfire-def kit-dev-coldfire-xilinx_5213 kit-dev-coldfire-xilinx_5213 ':'
# 指定值：只勾 Curved edges，其他保持
td pic-curved pic_programmer pic_programmer 'pt "Add teardrops with specified values:"; checkon "Curved edges"'
td stick-curved stickhub StickHub 'pt "Add teardrops with specified values:"; checkon "Curved edges"'
td interf-curved interf_u interf_u 'pt "Add teardrops with specified values:"; checkon "Curved edges"'
# 加上導線對導線
td pic-t2t pic_programmer pic_programmer 'pt "Track to track"'
td stick-t2t stickhub StickHub 'pt "Track to track"'
td interf-t2t interf_u interf_u 'pt "Track to track"'
# royalblue：移除全部；移除全部後再用預設值產生
td rb-remove royalblue54L_feather RoyalBlue54L-Feather 'pt "Remove all teardrops"'
td rb-redo royalblue54L_feather RoyalBlue54L-Feather 'pt "Remove all teardrops"; pt "Apply"; sleep 8; pt "Add teardrops with default values for shape"'

ls -la /out/pcb22-* >&2
