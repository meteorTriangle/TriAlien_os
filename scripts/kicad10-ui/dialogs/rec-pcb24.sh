#!/bin/sh
# KiCad 10.0.8 淚滴（15-G2）：淚滴實驗板 tdlab2（18 格：跨兩段、T 形分岔、沒有下一段、焊盤在覆銅裡、焊盤轉角、兩層、
# 兩端都有過孔；spec 由 scratchpad/td/mkspec2.cjs 產生，zonelab.cjs 寫出）。範圍與篩選：只有 PTH、只有圓形焊盤、移除過孔的淚滴。
# 執行方式：sh runrec.sh rec-pcb24.sh ["名稱 …"]
P=pcb24
. /t/pcbdraw-lib.sh
T="Set Teardrops"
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
again() { $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
pt() { $M press "$T" "$1" >&2 || echo "press 失敗：$1" >&2; sleep 0.8; }
st() { $M settext "$T" "$1" "$2" >&2 || echo "settext 失敗：$1" >&2; sleep 0.4; }
# 三態的勾選框：按到變成想要的狀態為止（$2：on／off）
checkto() {
  for _ in 1 2 3; do
    $M tree "$T" /tmp/td.txt >/dev/null 2>&1
    line=$(grep "check box '$1'" /tmp/td.txt | head -1)
    case "$2" in
      on) echo "$line" | grep -q "\[checked" && return 0;;
      off) echo "$line" | grep -q "checked\|indeterminate" || return 0;;
    esac
    pt "$1"
  done
  echo "勾選狀態不對：$1 $2" >&2
}
td() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
  openlab tdlab2
  menu "Edit/Edit Teardrops..."
  if dlg "$name-open"; then
    eval "$2"
    again "$name-set"
    pt "Apply and Close"
    for _ in $(seq 60); do $M list 2>/dev/null | grep -q "| $T\$" || break; sleep 1; done
    sleep 3; nodialogs "$name"
    W=$(xdotool search --name " — PCB Editor" | head -1); xdotool windowactivate --sync "$W"; sleep 1
    xdotool key ctrl+s; sleep 5; setup_wizard; nodialogs "$name-save"
    cp /tmp/b/tdlab2.kicad_pcb "/out/$P-$name.kicad_pcb"
    shot "$name-done"
  fi
  nodialogs "$name"
  pkill -9 pcbnew; sleep 2
}

SPEC='pt "Add teardrops with specified values:"'
td def ':'
# 三態勾選框一開始是「不變」（tree 文字看不出來），點一下變成不勾
td nospan "$SPEC; pt 'Allow teardrops to span two track segments'"
# 範圍：只有 PTH（取消 SMD 與過孔）
td pthonly "pt 'SMD pads'; pt 'Vias'"
# 篩選：只有圓形焊盤
td roundonly "pt 'Round pads only'"
# 先用預設值產生，再只移除過孔的（取消 PTH 與 SMD，選 Remove teardrops）
td rmvias 'pt "Apply"; sleep 8; pt "PTH pads"; pt "SMD pads"; pt "Remove teardrops"'
