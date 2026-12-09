#!/bin/sh
# KiCad 10.0.8 群組（15-H2）第七輪：放大後命名群組的標題列、點群組裡封裝的 Value 文字。
# 執行方式：sh runrec.sh rec-pcb32.sh ["名稱 …"]
P=pcb32
. /t/pcbdraw-lib.sh
ctx() {
  cname=$3; cnote=$4
  set -- $(at "$1" "$2")
  xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 3; sleep 2
  shot "ctx-$cname"
  $M popup "PCB ctx $cname" "/out/$P-ctx-$cname.md" "closeup：$cnote" >&2 || echo "popup 失敗：$cname" >&2
  xdotool key Escape; sleep 1
}
ctxdo() { set -- $(at "$1" "$2") "$3"; xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 3; sleep 2; $M popupdo "$3" >&2 || { echo "popupdo 失敗：$3" >&2; xdotool key Escape; }; sleep 2; }
shiftclick() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool keydown shift click 1 keyup shift; sleep 1; }
boxsel() {
  set -- $(at "$1" "$2") $(at "$3" "$4")
  xdotool mousemove "$1" "$2"; sleep 0.4; xdotool mousedown 1; sleep 0.3
  xdotool mousemove $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 )); sleep 0.3
  xdotool mousemove "$3" "$4"; sleep 0.5; xdotool mouseup 1; sleep 1
}
three() { boxsel 92.5 101.2 111.5 109.8; }
two() { click 99 107; shiftclick 108 104; }
grp() { two; ctxdo 108 104 "Grouping > Group Items"; key Escape; }
st() { $M settext "$T" "$1" "$2" >&2 || echo "settext 失敗：$1" >&2; sleep 0.4; }
pt() { $M press "$T" "$1" >&2 || echo "press 失敗：$1" >&2; sleep 0.8; }
ok() { pt OK; sleep 2; nodialogs ok; }
# Move Exactly：只轉 90°
mxr() { key shift+m; dlg "$1"; st "Rotate:" 90; ok; }
lclick() { xdotool click 1; sleep 1.5; }
mx() { key shift+m; dlg "$1"; st "Move X:" "$2"; st "Move Y:" "$3"; [ -n "${4:-}" ] && st "Rotate:" "$4"; ok; }
# 慢慢拖：按下後分 8 步移到終點（rec-pcb30 grpdrag 一次移兩步，KiCad 沒有拖動）
sdrag() {
  set -- $(at "$1" "$2") $(at "$3" "$4")
  xdotool mousemove "$1" "$2"; sleep 0.6; xdotool mousedown 1; sleep 0.6
  for i in 1 2 3 4 5 6 7 8; do xdotool mousemove $(( $1 + ($3 - $1) * i / 8 )) $(( $2 + ($4 - $2) * i / 8 )); sleep 0.25; done
  sleep 0.8; xdotool mouseup 1; sleep 1.5
}
p1box() { boxsel 92.8 103.6 96.6 108.4; }

run grpnamezoom 'grp; click 99 107; key e; dlg grpnamezoom-dlg; st "Group name:" G1; ok; click 99 107; move 104 101; key F1; key F1; sleep 1; shot grpnamezoom-in; key F2; key F2; key F2; key F2; sleep 1; shot grpnamezoom-out'
run grpval 'grp; click 101.2 107.5; shot grpval-sel'
echo done
