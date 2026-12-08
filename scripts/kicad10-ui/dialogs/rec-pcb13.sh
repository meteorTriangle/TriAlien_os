#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的 DRC 對話框（15-F2）：Inspect › Design Rules Checker 開啟、Run DRC 後的各分頁、
# 畫布上的標記。用範例板（/corpus/demos，唯讀，先複製到 /tmp/b）：microwave（短路、間距、文字）、
# multichannel_mixer-unrouted（未連接）。
# 執行方式：sh runrec.sh rec-pcb13.sh ["名稱 …"]
P=pcb13
. /t/pcbdraw-lib.sh

# openboard <demos 下的目錄> <板名>：複製整個專案目錄後開 pcbnew（1400×900、Home）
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
# 對話框目前的控制項與截圖（不等新視窗）
again() { $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
# drcrun <名稱>：開 DRC 對話框、截圖、Run DRC、等完成、各分頁（Ctrl+PageDown 切換）截圖
drcrun() {
  menu "Inspect/Design Rules Checker"
  dlg "$1-open" || return 1
  $M press "$T" "Run DRC" >&2; sleep "${2:-10}"
  again "$1-run"
  for k in 1 2 3; do xdotool key ctrl+Page_Down; sleep 1.5; again "$1-tab$k"; done
}

drcexp() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
  openboard "$2" "$3"
  shot "$name-board"
  drcrun "$name" "$4"
  # 關掉對話框後畫布上的標記
  nodialogs "$name"; sleep 1; shot "$name-markers"
  pkill -9 pcbnew; sleep 2
}

drcexp mw microwave microwave 10
drcexp unr multichannel multichannel_mixer-unrouted 15

ls -la /out/pcb13-* >&2
