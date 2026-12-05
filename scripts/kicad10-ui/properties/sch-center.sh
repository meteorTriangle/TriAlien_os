#!/bin/sh
# KiCad 10.0.8 的 Properties 面板截圖（原理圖，點選物件中心）。截圖由人工抄錄到 web/packages/kicad-ui/kicad10/panels/properties.md。
# 座標依 1400×900 的 Xvfb 與 KiCad 預設面板配置；KiCad 每次開啟時面板分隔位置可能不同，截圖後要確認面板標題不是
# 「No objects selected」。執行（在 repo 根目錄，需要 record.sh 建好的 webos-kicad-ui:10.0.8 映像）：
#   mkdir -p /tmp/kprops && docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
#     -v "$PWD/scripts/kicad10-ui:/rec:ro" -v "$PWD/scripts/kicad10-ui/properties:/t:ro" -v /tmp/kprops:/out \
#     --entrypoint sh webos-kicad-ui:10.0.8 /t/sch-center.sh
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
rm -rf /tmp/ctxdemo && python3 /rec/ctxdemo.py /tmp/ctxdemo
first=1
mk() { mkdir -p /tmp/d/$1; printf '(kicad_sch (version 20250114) (generator "eeschema") (generator_version "9.0") (uuid "11111111-1111-1111-1111-111111111111") (paper "A4")\n%s\n(sheet_instances (path "/" (page "1"))) (embedded_fonts no))\n' "$2" > /tmp/d/$1/$1.kicad_sch; echo '{}' > /tmp/d/$1/$1.kicad_pro; }
W() { echo "(wire (pts (xy $1 $2) (xy $3 $4)) (stroke (width 0) (type default)) (uuid \"$5\"))"; }
mk junc "$(W 80.01 100.33 100.33 100.33 a0000000-0000-0000-0000-000000000001)
$(W 100.33 100.33 120.65 100.33 a0000000-0000-0000-0000-000000000002)
$(W 100.33 80.01 100.33 100.33 a0000000-0000-0000-0000-000000000003)
$(W 100.33 100.33 100.33 120.65 a0000000-0000-0000-0000-000000000004)
(junction (at 100.33 100.33) (diameter 0) (color 0 0 0 0) (uuid \"a0000000-0000-0000-0000-000000000005\"))"
mk entry '(bus_entry (at 100.33 100.33) (size 2.54 2.54) (stroke (width 0) (type default)) (uuid "a0000000-0000-0000-0000-000000000006"))'
mk tbox '(text_box "Box text" (exclude_from_sim no) (at 90.17 95.25 0) (size 20.32 10.16) (margins 0.9525 0.9525 0.9525 0.9525) (stroke (width 0) (type solid)) (fill (type none)) (effects (font (size 1.27 1.27)) (justify left top)) (uuid "a0000000-0000-0000-0000-000000000007"))'
mk rect '(rectangle (start 90.17 95.25) (end 110.49 105.41) (stroke (width 0) (type default)) (fill (type none)) (uuid "a0000000-0000-0000-0000-000000000008"))'
mk gline '(polyline (pts (xy 80.01 100.33) (xy 120.65 100.33)) (stroke (width 0) (type default)) (uuid "a0000000-0000-0000-0000-000000000009"))'
prop() {  # $1 file  $2 out name  $3 title  $4 center|corner|all
  rm -f "$HOME/.config/kicad/10.0/eeschema.json"
  eeschema "$1" >/dev/null 2>&1 &
  PID=$!
  t="$3 — Schematic Editor"
  for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- "$t" && break; sleep 1; done
  sleep 4; setup_wizard; sleep 1
  w=$(xdotool search --name "$t" | head -1)
  xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
  xdotool windowactivate --sync "$w"; sleep 2
  # 關掉 Schematic Hierarchy 與 Selection Filter，Properties 拉寬
  xdotool mousemove 291 405 click 1; sleep 1
  xdotool mousemove 292 719 click 1; sleep 1
  xdotool mousemove 304 600 mousedown 1; sleep 0.3; xdotool mousemove 420 600; sleep 0.3; xdotool mousemove 560 600; sleep 0.3; xdotool mouseup 1; sleep 1
  c="598 83 767 760"; set -- "$@" $c
  xdotool mousemove 1300 820 click 1; sleep 0.5
  xdotool key Escape ctrl+Home; sleep 2
  case "$4" in
    center) import -window root /tmp/s.png; L=$(convert /tmp/s.png -crop 500x1+500+820 +repage txt:- | grep -m1 "(245,244,239" | sed 's/^\([0-9]*\),.*/\1/'); L=$((L + 500)); xdotool mousemove $(( (L + 1365) / 2 + 1 )) 478 click 1 ;;
    all) xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key ctrl+a ;;
    *) xdotool mousemove $(($5 + 20)) $(($6 + 20)) click 1 ;;
  esac
  sleep 2
  echo "$2 mouse $(xdotool getmouselocation)" >&2
  import -window root "/out/$2.png"
  kill -9 $PID 2>/dev/null; sleep 1
}
prop /tmp/d/junc/junc.kicad_sch junction junc center
prop /tmp/d/entry/entry.kicad_sch bus-entry entry center
