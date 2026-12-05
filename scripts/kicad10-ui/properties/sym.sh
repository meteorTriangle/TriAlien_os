#!/bin/sh
# KiCad 10.0.8 的 Properties 面板截圖（符號編輯器，demo/demo.kicad_sym）。截圖由人工抄錄到 web/packages/kicad-ui/kicad10/panels/properties.md。
# 座標依 1400×900 的 Xvfb 與 KiCad 預設面板配置；KiCad 每次開啟時面板分隔位置可能不同，截圖後要確認面板標題不是
# 「No objects selected」。執行（在 repo 根目錄，需要 record.sh 建好的 webos-kicad-ui:10.0.8 映像）：
#   mkdir -p /tmp/kprops && docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
#     -v "$PWD/scripts/kicad10-ui:/rec:ro" -v "$PWD/scripts/kicad10-ui/properties:/t:ro" -v /tmp/kprops:/out \
#     --entrypoint sh webos-kicad-ui:10.0.8 /t/sym.sh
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
cp -r /t/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
$M open " — Schematic Editor" "Tools/Symbol Editor"
for _ in $(seq 60); do $M list 2>/dev/null | grep -q -- " — Symbol Editor" && break; sleep 1; done
sleep 8
w=$(xdotool search --name " — Symbol Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 2
import -window root /out/start.png
load() {
  xdotool mousemove 150 117 click 1; sleep 0.5
  xdotool key ctrl+a; xdotool type --delay 60 "$1"; sleep 2
  xdotool key Down; sleep 0.5; xdotool key Down; sleep 0.5; xdotool key Return; sleep 3
}
sel() { xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key ctrl+a; sleep 2; import -window root "/out/$1.png"; echo "$1 done" >&2; }
at() { xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool mousemove 855 474 click 1; sleep 2; import -window root "/out/$1.png"; echo "$1 done" >&2; }
load XRECT
xdotool mousemove 150 426 mousedown 1; sleep 0.3; xdotool mousemove 150 300; sleep 0.3; xdotool mousemove 150 190; sleep 0.3; xdotool mouseup 1; sleep 1
xdotool mousemove 1300 820 click 1; sleep 1; import -window root /out/none2.png
xdotool mousemove 18 805 click 1; sleep 0.5; xdotool mousemove 18 845 click 1; sleep 0.5
sel rect2
xdotool mousemove 18 805 click 1; sleep 0.5
load XTEXT; at text2
load XBOX; at textbox2
load XFIELD; at field2
