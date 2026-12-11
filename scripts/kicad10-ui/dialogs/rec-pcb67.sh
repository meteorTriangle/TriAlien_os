#!/bin/sh
# KiCad 10.0.8：拖曳走線（16-H1／H2）。routedemo `routed drag`（同 routed，N3 改走 F 面 (93,98)→(97,98)→(99,100)、
# 過孔 (99,100)、B 面 →(106,107)，沒有短路）：N1 三段共線 (93,94)→(98,94)→(103,94)→(110,94)；N2 (93,96)→(106,96)→(110,100)；
# N4 (93,100)→(96,103)→(110,103)。
# drag <鍵> <x0 y0> <x1 y1>：游標移到 (x0,y0) 按鍵（d＝Drag 45 Degree Mode、g＝Drag Free Angle），8 步滑到 (x1,y1)，
# 截圖（-mid），在 (x1,y1) 點擊固定，Escape。選取工具直接按住拖（mdrag）用 Preferences 的預設「Drag (45 degree mode)」。
# 執行方式：sh runrec.sh rec-pcb67.sh ["名稱 …"]
P=pcb67
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
drag() { echo "move $2 $3; key $1; glide $2 $3 $4 $5; frame \$name-mid; click $4 $5; key Escape"; }
mdrag() {
  set -- $(at "$1" "$2") "$3" "$4"
  xdotool mousemove "$1" "$2"; sleep 0.4; xdotool mousedown 1; sleep 0.3
  set -- $(at "$3" "$4") "$1" "$2"
  awk -v a="$3" -v b="$4" -v c="$1" -v d="$2" 'BEGIN{for(i=1;i<=8;i++) printf "%d %d\n", a+(c-a)*i/8, b+(d-b)*i/8}' |
    while read -r sx sy; do xdotool mousemove "$sx" "$sy"; sleep 0.25; done
  sleep 1; frame "$name-mid"; xdotool mouseup 1; sleep 1.5; key Escape
}
# mode <選項…>：開 Interactive Router Settings，依序按下選項，OK（同 rec-pcb60）
mode() {
  menu "Route/Interactive Router Settings…"; dlg "$name-dlg" || return 0
  for c in "$@"; do press "$T" "$c"; done
  $M tree "$T" "/out/$P-$name-set.txt" >/dev/null 2>&1
  press "$T" OK
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
}

board routed drag
# H1：D 拖一段（往上 2、往上 0.5、游標斜著走、接焊盤的第一段、接通孔的最後一段、N4 往下、N2 的斜段）
run dseg "$(drag d 100 94 100 92)"
run dsegs "$(drag d 100 94 100 93.5)"
run dsegx "$(drag d 100 94 101.5 92)"
run dend "$(drag d 95 94 95 92)"
run dlast "$(drag d 106 94 106 92)"
run dn4 "$(drag d 104 103 104 106)"
run ddiag "$(drag d 108 98 109 97)"
# 轉角、過孔
run dcorner "$(drag d 106 96 105 98)"
run dcorn4 "$(drag d 96 103 98 105)"
run dvia "$(drag d 99 100 101 101)"
# G：自由角度
run gseg "$(drag g 104 103 104 106)"
run gseg1 "$(drag g 100 94 100 92)"
run gcorner "$(drag g 106 96 105 98)"
run gvia "$(drag g 99 100 101 101)"
# 在障礙物旁邊拖（Walk around）：N2 往上靠近 N1；N2 往下穿過 N3 的過孔
run dobst "$(drag d 100 96 100 94.3)"
run dobst2 "$(drag d 100 96 100 99.5)"
# 拖到一半按 Escape；選取工具按住拖
run desc "move 100 94; key d; glide 100 94 100 92; key Escape; frame desc-after"
run mdrag "mdrag 100 94 100 92"
# H2：Smooth dragged segments 關掉、Optimize entire track being dragged 打開
run dsegns "mode 'Smooth dragged segments'; $(drag d 100 94 100 92)"
run dcorns "mode 'Smooth dragged segments'; $(drag d 106 96 105 98)"
run dn4ns "mode 'Smooth dragged segments'; $(drag d 104 103 104 106)"
run dsegoe "mode 'Optimize entire track being dragged'; $(drag d 100 94 100 92)"
run dcornoe "mode 'Optimize entire track being dragged'; $(drag d 106 96 105 98)"
run dn4oe "mode 'Optimize entire track being dragged'; $(drag d 104 103 104 106)"
echo finished
