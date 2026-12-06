#!/bin/sh
# KiCad 10.0.8 符號編輯器的剪貼簿格式（D12A-63）：在示範符號庫 properties/demo 的符號中選取一個物件（腳位、矩形、圓、弧、多邊形、文字）
# 按 Ctrl+C，讀出 CLIPBOARD 的文字到 /out/symclip-<物件>.txt；另測 Ctrl+X 後符號是否少了該物件。
# 執行方式同 rec-sym.sh，腳本換成 /t/rec-symclip.sh。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
$M open " — Schematic Editor" "Tools/Symbol Editor"
for _ in $(seq 60); do $M list 2>/dev/null | grep -q -- " — Symbol Editor" && break; sleep 1; done
sleep 8
w=$(xdotool search --name " — Symbol Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 2
load() {
  xdotool mousemove 150 117 click 1; sleep 0.5
  xdotool key ctrl+a; xdotool type --delay 60 "$1"; sleep 2
  xdotool key Down; sleep 0.5; xdotool key Down; sleep 0.5; xdotool key Return; sleep 3
}
blank() { xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 0.5; }
center() { blank; xdotool mousemove 855 474 click 1; sleep 1.5; }
pick() { blank; xdotool mousemove "$1" "$2" click 1; sleep 1.5; }
for s in XPIN XRECT XCIRCLE XARC XPOLY XTEXT; do
  load $s
  case $s in
    XCIRCLE) pick 855 222 ;;
    XARC) pick 855 310 ;;
    *) center ;;
  esac
  xdotool key ctrl+c; sleep 1
  n=$(echo "$s" | tr A-Z a-z | sed "s/^x//")
  python3 /rec/xclip.py get > /out/symclip-$n.txt 2>/out/symclip-$n.err || true
  import -window root /out/symclip-$n.png
done
# 全選（不含隱藏欄位的符號整個）後複製
load XRECT; blank; xdotool mousemove 1300 820 click 1; xdotool key ctrl+a; sleep 1
xdotool key ctrl+c; sleep 1
python3 /rec/xclip.py get > /out/symclip-all.txt 2>/dev/null || true
