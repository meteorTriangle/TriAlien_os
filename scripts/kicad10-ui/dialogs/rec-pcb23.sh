#!/bin/sh
# KiCad 10.0.8 淚滴（15-G2）：淚滴實驗板 tdlab（42 格：各種焊盤／過孔、角度、偏心、線寬上限、上限值、兩段走線、圓弧、
# 導線對導線；spec 由 scratchpad/td/mkspec.cjs 產生，zonelab.cjs 寫出）。每個實驗用 Edit › Edit Teardrops... 產生後存檔。
# 執行方式：sh runrec.sh rec-pcb23.sh ["名稱 …"]
P=pcb23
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
  openlab tdlab
  menu "Edit/Edit Teardrops..."
  if dlg "$name-open"; then
    eval "$2"
    again "$name-set"
    pt "Apply and Close"
    for _ in $(seq 60); do $M list 2>/dev/null | grep -q "| $T\$" || break; sleep 1; done
    sleep 3; nodialogs "$name"
    W=$(xdotool search --name " — PCB Editor" | head -1); xdotool windowactivate --sync "$W"; sleep 1
    xdotool key ctrl+s; sleep 5; setup_wizard; nodialogs "$name-save"
    cp /tmp/b/tdlab.kicad_pcb "/out/$P-$name.kicad_pcb"
    shot "$name-done"
  fi
  nodialogs "$name"
  pkill -9 pcbnew; sleep 2
}

SPEC='pt "Add teardrops with specified values:"'
td def ':'
td curved "$SPEC; checkto 'Curved edges' on"
td t2t 'pt "Track to track"'
td t2tcurved "pt 'Track to track'; $SPEC; checkto 'Curved edges' on"
# 最佳長度 100%、最佳寬度 50%（分開 L 與 W）
td bestlw "$SPEC; st 'Best length (L):' 100; st 'Best width (W):' 50"
# 上限：最大長度 0.3、最大寬度 0.5
td maxlw "$SPEC; st 'Maximum length (L):' 0.3; st 'Maximum width (W):' 0.5"
# 線寬上限 50%
td filter "$SPEC; st 'Track width limit:' 50"
# 不允許跨兩段
td nospan "$SPEC; checkto 'Allow teardrops to span two track segments' off"
# 指定值：曲線＋最佳長度 80%
td curved80 "$SPEC; checkto 'Curved edges' on; st 'Best length (L):' 80"

ls -la /out/pcb23-* >&2
