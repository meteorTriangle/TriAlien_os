#!/bin/sh
# KiCad 10.0.8 放置與排列（15-H）第五輪：群組（15-H2：加入、三個成員移出一個、改名、翻面、巢狀與解散外層、進入後離開、拖曳、走線群組的旋轉中心）
# 與移動後的網路（全板重算還是只看動過的物件、沒有網路的走線、沒有網路的焊盤、整串走線移到焊盤上）。
# 網路實驗用 PREP＋pcbpatch.py 在產生的 closeup 板上多加一條走線。
# 執行方式：sh runrec.sh rec-pcb30.sh ["名稱 …"]
P=pcb30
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
drag() {
  set -- $(at "$1" "$2") $(at "$3" "$4")
  xdotool mousemove "$1" "$2"; sleep 0.4; xdotool mousedown 1; sleep 0.3
  xdotool mousemove $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 )); sleep 0.3
  xdotool mousemove "$3" "$4"; sleep 0.6; xdotool mouseup 1; sleep 1
}
CU=/tmp/cu
# 碰到 P1 焊盤（N3）的 N1 走線；沒有網路的走線（端點在 (93.5, 108)）
SEG_N1='(segment (start 95 106) (end 95 109) (width 0.25) (layer "F.Cu") (net "N1") (uuid "c2000000-0000-0000-0000-000000000001"))'
SEG_NONE='(segment (start 90.5 108) (end 93.5 108) (width 0.25) (layer "F.Cu") (uuid "c2000000-0000-0000-0000-000000000002"))'

# 群組
run grpadd2 'grp; click 95 106; shiftclick 99 107; ctx 99 107 grpadd2 "選 P1 後 Shift 點群組（P2、B1）按右鍵"; ctxdo 99 107 "Grouping > Add Items"'
run grprem3 'three; ctxdo 99 107 "Grouping > Group Items"; key Escape; dclick 99 107; shot grprem3-in; click 99 107; shot grprem3-sel; ctxdo 99 107 "Grouping > Remove Items"'
run grpname 'grp; click 99 107; key e; dlg grpname-dlg; st "Name:" G1; ok'
run grpflip 'grp; click 99 107; key f'
run grpnest 'grp; click 99 107; shiftclick 96.5 95; ctxdo 96.5 95 "Grouping > Group Items"; key Escape; click 99 107; shot grpnest-sel'
run grpungnest 'grp; click 99 107; shiftclick 96.5 95; ctxdo 96.5 95 "Grouping > Group Items"; key Escape; click 99 107; ctxdo 99 107 "Grouping > Ungroup Items"'
run grpleave 'grp; dclick 99 107; ctx 104 92.5 grpleave "進入群組後在空白處按右鍵"; key Escape; shot grpleave-esc1; key Escape; click 99 107; shot grpleave-sel'
run grpdrag 'grp; drag 99 107 101 109'
run grptrack 'click 96.5 95; shiftclick 100 97.5; ctxdo 100 97.5 "Grouping > Group Items"; key Escape; click 96.5 95; key r'

# 移動後的網路
PREP='python3 /t/pcbpatch.py "$CU/$name/closeup.kicad_pcb" "$SEG_N1"'
run netload 'true'
run netglobal 'click 107 95; mx netglobal-mx 0 1'
run netglobaltext 'click 102.5 91.5; mx netglobaltext-mx 0 1'
PREP='python3 /t/pcbpatch.py "$CU/$name/closeup.kicad_pcb" "$SEG_NONE"'
run netnone 'click 95 106; mx netnone-mx -1.5 2'
PREP=''
run netpadnone 'click 99 107; mx netpadnone-mx -3 -10.8'
run netchain 'boxsel 92.5 94.5 100.6 100.6; mx netchain-mx -4 11'
echo done
