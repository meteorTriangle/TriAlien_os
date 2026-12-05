# KiCad 10.0.8 對話框記錄的共用部分（由其他腳本 `. /t/common.sh` 載入）：啟動 Xvfb＋AT-SPI＋openbox、產生示範原理圖、
# 開啟原理圖並全選，以及讀出對話框（`menus.py tree`：控制項的角色、名稱、值、狀態與相對於對話框的位置）並截圖到 /out。
# 示範檔：ctxdemo.py 的各種物件，另加 junc（四條導線＋接點）、wires（兩條導線）、entry、tbox、rect、gline。
set -u
M="python3 /rec/menus.py"
export HOME=/tmp/khome DISPLAY=:99 GTK_MODULES=gail:atk-bridge NO_AT_BRIDGE=0
mkdir -p "$HOME"
Xvfb :99 -screen 0 1400x900x24 >/dev/null 2>&1 &
sleep 1
eval "$(dbus-launch --sh-syntax)"
/usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 &
sleep 2
openbox >/dev/null 2>&1 &
sleep 1
setup_wizard() {
  for _ in $(seq 8); do
    w=$(xdotool search --name "KiCad Setup" 2>/dev/null | head -1) || true
    [ -z "$w" ] && return 0
    eval "$(xdotool getwindowgeometry --shell "$w")"
    xdotool mousemove $((X + 529)) $((Y + 423)) click 1
    sleep 2
  done
}
rm -rf /tmp/ctxdemo && python3 /rec/ctxdemo.py /tmp/ctxdemo >/dev/null
# 開啟原理圖 $1（ctxdemo 的名稱），全選
open_sch() {
  eeschema "/tmp/ctxdemo/$1/$1.kicad_sch" >/dev/null 2>&1 &
  PID=$!
  t="$1 — Schematic Editor"
  for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- "$t" && break; sleep 1; done
  sleep 4; setup_wizard; sleep 1
  W=$(xdotool search --name "$t" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 2
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 1300 820 click 1; sleep 0.5
  xdotool key Escape ctrl+Home; sleep 1
}
select_all() { xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key ctrl+a; sleep 1; }
# 等待標題含 $1 的視窗／對話框，讀出控制項並截圖到 /out/$2
grab() {
  for _ in $(seq 30); do $M list 2>/dev/null | grep -q -- "$1" && break; sleep 0.5; done
  sleep 1.5
  $M tree "$1" "/out/$2.txt" 2>&1 | tail -1
  import -window root "/out/$2.png"
}
close_all() { kill -9 $PID 2>/dev/null; sleep 1; }
mk() { mkdir -p /tmp/ctxdemo/$1; printf '(kicad_sch (version 20250114) (generator "eeschema") (generator_version "9.0") (uuid "11111111-1111-1111-1111-111111111111") (paper "A4")\n%s\n(sheet_instances (path "/" (page "1"))) (embedded_fonts no))\n' "$2" > /tmp/ctxdemo/$1/$1.kicad_sch; echo '{}' > /tmp/ctxdemo/$1/$1.kicad_pro; }
W() { echo "(wire (pts (xy $1 $2) (xy $3 $4)) (stroke (width 0) (type default)) (uuid \"$5\"))"; }
mk junc "$(W 80.01 100.33 100.33 100.33 a0000000-0000-0000-0000-000000000001)
$(W 100.33 100.33 120.65 100.33 a0000000-0000-0000-0000-000000000002)
$(W 100.33 80.01 100.33 100.33 a0000000-0000-0000-0000-000000000003)
$(W 100.33 100.33 100.33 120.65 a0000000-0000-0000-0000-000000000004)
(junction (at 100.33 100.33) (diameter 0) (color 0 0 0 0) (uuid \"a0000000-0000-0000-0000-000000000005\"))"
mk wires "$(W 80.01 100.33 120.65 100.33 a0000000-0000-0000-0000-000000000011)
$(W 80.01 110.49 120.65 110.49 a0000000-0000-0000-0000-000000000012)"
mk entry '(bus_entry (at 100.33 100.33) (size 2.54 2.54) (stroke (width 0) (type default)) (uuid "a0000000-0000-0000-0000-000000000006"))'
mk tbox '(text_box "Box text" (exclude_from_sim no) (at 90.17 95.25 0) (size 20.32 10.16) (margins 0.9525 0.9525 0.9525 0.9525) (stroke (width 0) (type solid)) (fill (type none)) (effects (font (size 1.27 1.27)) (justify left top)) (uuid "a0000000-0000-0000-0000-000000000007"))'
mk rect '(rectangle (start 90.17 95.25) (end 110.49 105.41) (stroke (width 0) (type default)) (fill (type none)) (uuid "a0000000-0000-0000-0000-000000000008"))'
mk gline '(polyline (pts (xy 80.01 100.33) (xy 120.65 100.33)) (stroke (width 0) (type default)) (uuid "a0000000-0000-0000-0000-000000000009"))'
# 等待不是編輯器本身的新視窗（對話框），讀出控制項並截圖到 /out/$1
grab_dialog() {
  T=''
  for _ in $(seq 30); do
    T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v -- ' — Symbol Editor$' | grep -v '^$' | head -1)
    [ -n "$T" ] && break; sleep 0.5
  done
  sleep 1.5
  if [ -z "$T" ]; then echo "$1: no dialog" >&2; import -window root "/out/$1.png"; return 1; fi
  echo "$1: $T" >&2
  $M tree "$T" "/out/$1.txt" >/dev/null 2>&1
  import -window root "/out/$1.png"
}
