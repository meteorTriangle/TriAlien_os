#!/bin/sh
# 在輔助映像內執行（由 titles.sh 呼叫）。$1＝輸出檔。
set -eu
OUT=$1
M="python3 $(dirname "$0")/menus.py"
export HOME=/tmp/khome DISPLAY=:99 GTK_MODULES=gail:atk-bridge NO_AT_BRIDGE=0
mkdir -p "$HOME"
cp -r /proj /tmp/ch
cp -r /proj /tmp/ro
chmod -R a-w /tmp/ro
Xvfb :99 -screen 0 1400x900x24 >/dev/null 2>&1 &
sleep 1
eval "$(dbus-launch --sh-syntax)"
/usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 &
sleep 2
openbox >/dev/null 2>&1 &
sleep 1
# 第一次啟動的設定精靈（同 inside.sh）
setup_wizard() {
  for _ in $(seq 8); do
    w=$(xdotool search --name "KiCad Setup" 2>/dev/null | head -1) || true
    [ -z "$w" ] && return 0
    eval "$(xdotool getwindowgeometry --shell "$w")"
    xdotool mousemove $((X + 529)) $((Y + 423)) click 1
    sleep 2
  done
}
wait_for() {
  for _ in $(seq 60); do $M list 2>/dev/null | grep -q -- "$1" && return 0; sleep 1; done
  echo "等不到視窗：$1" >&2
  exit 1
}
# 記錄標題以 $2 結尾的視窗
rec() {
  t=$($M list 2>/dev/null | sed -n "s/^frame | \(.*$2\)\$/\1/p" | head -1)
  [ -n "$t" ] || { echo "找不到 $2（$1）" >&2; exit 1; }
  printf '%s\t%s\n' "$1" "$t" >>"$OUT"
}
: >"$OUT"
kicad /tmp/ch/complex_hierarchy.kicad_pro >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q "KiCad 10.0" && break; sleep 1; done
sleep 4; setup_wizard; sleep 2
rec project ' — KiCad 10.0'

$M open "KiCad 10.0" "Tools/Schematic Editor"
wait_for ' — Schematic Editor'
sleep 6
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900
sleep 2
xdotool windowactivate --sync "$w"
xdotool mousemove 700 450
sleep 1
rec schematic-root ' — Schematic Editor'
xdotool key Next; sleep 3
rec schematic-sheet ' — Schematic Editor'
$M open " — Schematic Editor" "Edit/Select All"; sleep 1
xdotool key Delete; sleep 2
rec schematic-sheet-modified ' — Schematic Editor'

$M open " — Schematic Editor" "Tools/Symbol Editor"
wait_for ' — Symbol Editor'
sleep 8
rec symbol-none ' — Symbol Editor'
w=$(xdotool search --name " — Symbol Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900
sleep 2
xdotool windowactivate --sync "$w"
sleep 1
# 函式庫樹的過濾欄 → 第一個符號
xdotool mousemove 150 117 click 1; sleep 1
xdotool type --delay 80 "complex_hierarchy"; sleep 3
xdotool key Down; sleep 1; xdotool key Down; sleep 1; xdotool key Return; sleep 4
rec symbol ' — Symbol Editor'
xdotool mousemove 900 450 click 1; sleep 1
$M open " — Symbol Editor" "Edit/Select All"; sleep 1
xdotool key Delete; sleep 2
rec symbol-modified ' — Symbol Editor'
pkill -f kicad || true
sleep 3

# 根圖紙的修改標記（未修改的另一份複本）
cp -r /proj /tmp/ch2
eeschema /tmp/ch2/complex_hierarchy.kicad_sch >/dev/null 2>&1 &
wait_for ' — Schematic Editor'
sleep 6
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowactivate --sync "$w"
xdotool mousemove 700 450
sleep 1
$M open " — Schematic Editor" "Edit/Select All"; sleep 1
xdotool key Delete; sleep 2
rec schematic-root-modified ' — Schematic Editor'
pkill -f eeschema || true
sleep 3

eeschema /tmp/ro/complex_hierarchy.kicad_sch >/dev/null 2>&1 &
wait_for ' — Schematic Editor'
sleep 6
rec schematic-read-only ' — Schematic Editor'
pkill -f eeschema || true
sleep 3
kicad /tmp/ro/complex_hierarchy.kicad_pro >/dev/null 2>&1 &
wait_for ' — KiCad 10.0'
sleep 6
rec project-read-only ' — KiCad 10.0'
