#!/bin/sh
# KiCad 10.0.8 放置與排列（15-H）第三輪：兩個、三個封裝與群組、弧、覆銅、板框的右鍵選單；對齊（參考物件是游標下的）、
# 分佈、鎖定、群組／解散、Duplicate、Pack and Move、Swap 的存檔結果；Move Exactly 之後走線網路的變化
# （焊盤只以形狀碰到走線、兩個不同網路的焊盤碰到同一串走線、走線移到焊盤上）。
# 執行方式：sh runrec.sh rec-pcb28.sh ["名稱 …"]
P=pcb28
. /t/pcbdraw-lib.sh
ctx() {
  cname=$3; cnote=$4
  set -- $(at "$1" "$2")
  xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 3; sleep 2
  shot "ctx-$cname"
  $M popup "PCB ctx $cname" "/out/$P-ctx-$cname.md" "closeup：$cnote" >&2 || echo "popup 失敗：$cname" >&2
  xdotool key Escape; sleep 1
}
# 右鍵後執行選單項目（路徑用 " > " 分隔，Align/Distribute 的名稱含 /）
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
st() { $M settext "$T" "$1" "$2" >&2 || echo "settext 失敗：$1" >&2; sleep 0.4; }
pt() { $M press "$T" "$1" >&2 || echo "press 失敗：$1" >&2; sleep 0.8; }
ok() { pt OK; sleep 2; nodialogs ok; }
mx() { key shift+m; dlg "$1"; st "Move X:" "$2"; st "Move Y:" "$3"; [ -n "${4:-}" ] && st "Rotate:" "$4"; ok; }

run menus '
  two; shot two-sel; ctx 108 104 two "P2、Shift 加選 B1 後在 B1 上按右鍵"
  key Escape; three; shot three-sel; ctx 99 107 three "框選 P1、P2、B1 後在 P2 上按右鍵"
  key Escape; two; ctxdo 108 104 "Grouping > Group Items"; key Escape
  click 99 107; shot group-sel; ctx 99 107 group "P2、B1 群組後點 P2（選到群組）按右鍵"
  key Escape; click 95.5 102.5; ctx 95.5 102.5 arc "F.Cu 弧形走線按右鍵"
  key Escape; click 113 104.5; ctx 113 104.5 zone "覆銅區的邊按右鍵"
  key Escape; click 115 101; ctx 115 101 edge "板框（Edge.Cuts 矩形）的邊按右鍵"
'
# 對齊：參考物件是游標下的物件（動作說明「the item under the cursor」）
run alignt 'two; ctxdo 108 104 "Align/Distribute > Align to Top"'
run alignt2 'two; ctxdo 99 107 "Align/Distribute > Align to Top"'
run alignb 'two; ctxdo 108 104 "Align/Distribute > Align to Bottom"'
run alignl 'two; ctxdo 108 104 "Align/Distribute > Align to Left"'
run alignr 'two; ctxdo 108 104 "Align/Distribute > Align to Right"'
run alignhc 'two; ctxdo 108 104 "Align/Distribute > Align to Horizontal Center"'
run alignvc 'two; ctxdo 108 104 "Align/Distribute > Align to Vertical Center"'
run alignl3 'three; ctxdo 95 106 "Align/Distribute > Align to Left"'
run disth 'three; ctxdo 99 107 "Align/Distribute > Distribute Horizontally by Centers"'
run disthg 'three; ctxdo 99 107 "Align/Distribute > Distribute Horizontally with Even Gaps"'
run distv 'three; ctxdo 99 107 "Align/Distribute > Distribute Vertically by Centers"'
run distvg 'three; ctxdo 99 107 "Align/Distribute > Distribute Vertically with Even Gaps"'
# 鎖定：封裝、走線、微孔、板上文字、覆銅區
run lock 'click 99 107; key l; key Escape; click 96.5 95; key l; key Escape; click 107 95; key l; key Escape; click 102.5 91.5; key l; key Escape; click 113 104.5; key l; key Escape'
# 群組、三個的群組、群組後解散
run group 'two; ctxdo 108 104 "Grouping > Group Items"'
run group3 'three; ctxdo 99 107 "Grouping > Group Items"'
run ungroup 'two; ctxdo 108 104 "Grouping > Group Items"; key Escape; click 99 107; ctxdo 99 107 "Grouping > Ungroup Items"'
# Duplicate（游標從 P2 移到 (102, 110) 放下）、走線的 Duplicate、Pack and Move（三個封裝在 (100, 100)）、Swap
run dup 'click 99 107; key ctrl+d; move 100.5 108.5; move 102 110; sleep 1; xdotool click 1; sleep 1.5; key Escape'
run duptrack 'click 96.5 95; key ctrl+d; move 97.5 96; move 96.5 97; sleep 1; xdotool click 1; sleep 1.5; key Escape'
run pack 'three; move 100 100; key p; move 100.5 100.5; move 100 100; sleep 1.5; shot pack-live; xdotool click 1; sleep 1.5; key Escape'
run swap 'two; key alt+s'
run swap3 'three; key alt+s'
# 網路：P1 只以焊盤形狀碰到 F.Cu 走線（端點不在焊盤內）；B1 兩個不同網路的焊盤壓在同一條 B.Cu 走線；F.Cu 走線移到 P1 焊盤上
run netpad 'click 95.6 106.6; mx netpad-mx 1.5 -10.4'
run netconf 'click 108 104; mx netconf-mx -8 -6.5 60'
run nettrack 'click 96.5 95; mx nettrack-mx 0 11'
echo done
