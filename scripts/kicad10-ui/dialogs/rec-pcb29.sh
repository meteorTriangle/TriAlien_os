#!/bin/sh
# KiCad 10.0.8 放置與排列（15-H）第四輪：Pack and Move 的擺放位置與參考點（游標在不同位置、P 之後不移動、選取順序、Esc 取消）、
# Duplicate 取消、Move Exactly 多選的旋轉中心（兩個過孔、兩條走線、兩個封裝、封裝與過孔）、群組（15-H2：點選、移動、旋轉、
# Duplicate、刪除、鎖定、進入群組、加入與移出、框選一部分）。
# 執行方式：sh runrec.sh rec-pcb29.sh ["名稱 …"]
P=pcb29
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

# Pack：P 之後游標不動就放下；游標在別處；選取順序不同；Esc 取消
run packb 'three; move 96 108; key p; sleep 1.5; shot packb-live; lclick; key Escape'
run packc 'three; move 110.5 92.5; key p; sleep 1.5; shot packc-live; lclick; key Escape'
run packd 'click 108 104; shiftclick 95 106; shiftclick 99 107; move 110.5 92.5; key p; sleep 1.5; shot packd-live; lclick; key Escape'
run packe 'click 99 107; shiftclick 95 106; move 110.5 92.5; key p; sleep 1.5; shot packe-live; lclick; key Escape'
run packesc 'three; move 100 100; key p; sleep 1.5; shot packesc-live; key Escape; sleep 1; key Escape'
run dupesc 'click 99 107; key ctrl+d; move 100.5 108.5; move 102 110; sleep 1; key Escape; sleep 1; key Escape'
# Move Exactly 多選的旋轉中心（Rotate around selection center）
run mxvias 'click 100 95; shiftclick 107 95; mxr mxvias-mx'
run mxtrk2 'click 96.5 95; shiftclick 100 97.5; mxr mxtrk2-mx'
run mxp1p2 'click 95 106; shiftclick 99 107; mxr mxp1p2-mx'
run mxp1via 'click 95 106; shiftclick 100 95; mxr mxp1via-mx'
# 群組（15-H2）
run grpsel 'grp; click 99 107; shot grpsel-p2; key Escape; click 95.6 106.6; shot grpsel-pad'
run grpmove 'grp; click 99 107; key shift+m; dlg grpmove-mx; st "Move X:" 2; ok'
run grprot 'grp; click 99 107; key r'
run grpdup 'grp; click 99 107; key ctrl+d; move 100.5 108.5; move 102 110; sleep 1; lclick; key Escape'
run grpdel 'grp; click 99 107; key Delete'
run grplock 'grp; click 99 107; key l'
run grpenter 'grp; dclick 99 107; shot grpenter-in; key Escape; click 99 107; shot grpenter-sel; ctx 99 107 grpin "群組（P2、B1）雙擊進入後點 P2 按右鍵"; ctxdo 99 107 "Grouping > Remove Items"'
run grpadd 'grp; click 99 107; shiftclick 95 106; ctx 95 106 grpadd "選群組後 Shift 加選 P1 按右鍵"; click 99 107; shiftclick 95 106; ctxdo 95 106 "Grouping > Add Items"'
run grpbox 'grp; boxsel 95.5 103.8 102.5 110.2; shot grpbox-part; key Escape; boxsel 95.5 101.2 111.5 109.8; shot grpbox-all'
echo done
