#!/bin/sh
# KiCad 10.0.8 群組（15-H2）第六輪：改名與 Library link 的存檔格式、命名群組的訊息面板、點群組裡封裝的焊盤／編號、
# 框選 P1 後加入群組、群組＋封裝的右鍵選單、放大後群組框的邊距（mm 還是 px）、慢慢拖曳群組與封裝、混合選取的訊息面板。
# 執行方式：sh runrec.sh rec-pcb31.sh ["名稱 …"]
P=pcb31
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

run grpname 'grp; click 99 107; key e; dlg grpname-dlg; st "Group name:" G1; ok; click 99 107; shot grpname-sel'
run grplib 'grp; click 99 107; key e; dlg grplib-dlg; st "Library link:" "L:B"; ok; click 99 107; shot grplib-sel'
run grppad 'grp; click 99 108; shot grppad-sel; key Escape; click 96.8 107; shot grpref-sel'
run p1box 'p1box; shot p1box-sel; key Escape; click 94.25 106; shot p1edge-sel'
run grpaddbox 'grp; p1box; shiftclick 99 107; ctx 99 107 grpfp "框選 P1 後 Shift 點群組（P2、B1）按右鍵"; ctxdo 99 107 "Grouping > Add Items"; key Escape; click 99 107; shot grpaddbox-sel'
run grpzoom 'grp; click 99 107; move 104 106; key F1; key F1; sleep 1; shot grpzoom-in; key F2; key F2; key F2; key F2; sleep 1; shot grpzoom-out'
run grpdrag2 'grp; sdrag 99 107 101 109'
run fpdrag 'sdrag 99 107 101 109'
run fpdragpad 'sdrag 99 108 101 110'
run grpdragpad 'grp; sdrag 99 108 101 110'
run msgmix 'click 96.5 95; shiftclick 100 95; shiftclick 102.5 91.5; shot msgmix-sel'
echo done
