#!/bin/sh
# KiCad 10.0.8 放置與排列（15-H）第二輪：closeup 板上點封裝本體（P2 (99,107)、B1 (108,104) 兩個焊盤之間）的右鍵選單，
# 鎖定、群組、兩個與三個封裝的選單；Move Exactly、Position Relative To、Create Array（格狀、保留原位、環狀）、
# 對齊與分佈、鎖定、群組、Duplicate、Pack and Move 的存檔結果。
# 執行方式：sh runrec.sh rec-pcb27.sh ["名稱 …"]
P=pcb27
. /t/pcbdraw-lib.sh
ctx() {
  cname=$3; cnote=$4
  set -- $(at "$1" "$2")
  xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 3; sleep 2
  shot "ctx-$cname"
  $M popup "PCB ctx $cname" "/out/$P-ctx-$cname.md" "closeup：$cnote" >&2 || echo "popup 失敗：$cname" >&2
  xdotool key Escape; sleep 1
}
# 右鍵後執行選單項目（路徑用 / 分隔）
ctxdo() { set -- $(at "$1" "$2") "$3"; xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 3; sleep 2; $M popupdo "$3" >&2 || { echo "popupdo 失敗：$3" >&2; xdotool key Escape; }; sleep 2; }
shiftclick() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool keydown shift click 1 keyup shift; sleep 1; }
# 左上 → 右下拖曳框選（完全框住才選）
boxsel() {
  set -- $(at "$1" "$2") $(at "$3" "$4")
  xdotool mousemove "$1" "$2"; sleep 0.4; xdotool mousedown 1; sleep 0.3
  xdotool mousemove $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 )); sleep 0.3
  xdotool mousemove "$3" "$4"; sleep 0.5; xdotool mouseup 1; sleep 1
}
three() { boxsel 92.5 101.2 111.5 109.8; }
st() { $M settext "$T" "$1" "$2" >&2 || echo "settext 失敗：$1" >&2; sleep 0.4; }
pt() { $M press "$T" "$1" >&2 || echo "press 失敗：$1" >&2; sleep 0.8; }
ok() { pt OK; sleep 2; nodialogs ok; }

run menus '
  click 99 107; ctx 99 107 fp "前面的封裝 P2（兩個焊盤之間）按右鍵"
  key Escape; click 99 107; key l; ctx 99 107 locked "P2 按 L 鎖定後按右鍵"
  key Escape; click 99 107; key l; key Escape
  click 99 107; shiftclick 108 104; ctx 108 104 two "P2、Shift 加選 B1 後按右鍵"
  key Escape; three; shot three-sel; ctx 99 107 three "框選 P1、P2、B1 後在 P2 上按右鍵"
  key Escape; click 96.5 95; shiftclick 100 97.5; ctx 100 97.5 tracks "F.Cu 走線、Shift 加選 B.Cu 走線後按右鍵"
  key Escape; click 99 107; shiftclick 108 104; ctxdo 108 104 "Grouping/Group Items"
  key Escape; click 99 107; ctx 99 107 group "P2 與 B1 群組後點 P2（選到群組）按右鍵"
'
# Move Exactly
run mx 'click 99 107; key shift+m; dlg mx-open; st "Move X:" 2.5; st "Move Y:" -1.5; ok'
run mxrot 'click 99 107; key shift+m; dlg mxrot-open; st "Move X:" 1; st "Move Y:" 0; st "Rotate:" 45; ok'
run mxpolar 'click 99 107; key shift+m; dlg mxpolar-open; pt "Use polar coordinates"; dlg mxpolar-polar; st "Distance:" 3; st "Angle:" 30; ok'
run mxtrack 'click 96.5 95; key shift+m; dlg mxtrack-open; st "Move X:" 1; st "Move Y:" 2; ok'
run mxmulti 'click 99 107; shiftclick 108 104; key shift+m; dlg mxmulti-open; st "Move X:" -2; st "Move Y:" 1; st "Rotate:" 90; ok'
# Position Relative To：以 B1 為參考（Select Item… 後點 B1），距離 3、角度 90；另一個用格點原點、直角座標
run pr 'click 99 107; key shift+p; dlg pr-open; pt "Select Item…"; sleep 1.5; click 108 104; sleep 2; dlg pr-ref; st "Distance:" 3; st "Angle:" 90; ok'
run prgrid 'click 99 107; key shift+p; dlg prgrid-open; pt "Use Grid Origin"; pt "Use polar coordinates"; dlg prgrid-cart; st "Offset X:" 100; st "Offset Y:" 100; st "X:" 100; st "Y:" 100; ok'
# Create Array
run arr 'click 99 107; key ctrl+t; dlg arr-open; st "Horizontal count:" 3; st "Vertical count:" 2; ok'
run arrkeep 'click 99 107; key ctrl+t; dlg arrkeep-open; st "Horizontal count:" 2; st "Vertical count:" 1; st "Horizontal spacing:" 5; pt "Source items remain in place"; pt "Keep existing reference designators"; dlg arrkeep-set; ok'
run arrcirc 'click 99 107; key ctrl+t; dlg arrcirc-open; dlgclick 174 49; dlg arrcirc-tab; st "Center pos X:" 99; st "Center pos Y:" 102; st "Item count:" 3; st "Angle between items:" 60; dlg arrcirc-set; ok'
run arrtrack 'click 96.5 95; key ctrl+t; dlg arrtrack-open; st "Horizontal count:" 1; st "Vertical count:" 3; st "Vertical spacing:" 1; ok'
# 對齊與分佈
run alignt 'click 99 107; shiftclick 108 104; ctxdo 108 104 "Align/Distribute/Align to Top"'
run alignl 'click 99 107; shiftclick 108 104; ctxdo 108 104 "Align/Distribute/Align to Left"'
run alignhc 'click 99 107; shiftclick 108 104; ctxdo 108 104 "Align/Distribute/Align to Horizontal Center"'
run alignb3 'three; ctxdo 99 107 "Align/Distribute/Align to Bottom"'
run disth 'three; ctxdo 99 107 "Align/Distribute/Distribute Horizontally by Centers"'
run disthg 'three; ctxdo 99 107 "Align/Distribute/Distribute Horizontally with Even Gaps"'
run distv 'three; ctxdo 99 107 "Align/Distribute/Distribute Vertically by Centers"'
# 鎖定、群組
run lock 'click 99 107; key l; key Escape; click 96.5 95; key l; key Escape; click 107 95; key l; key Escape'
run group 'click 99 107; shiftclick 108 104; ctxdo 108 104 "Grouping/Group Items"'
# Duplicate（游標從 P2 移到 (102, 110) 再放下）、Pack and Move（三個封裝在 (100, 100) 放下）
run dup 'click 99 107; key ctrl+d; move 100.5 108.5; move 102 110; sleep 1; xdotool click 1; sleep 1.5; key Escape'
run duptrack 'click 96.5 95; key ctrl+d; move 97.5 96; move 96.5 97; sleep 1; xdotool click 1; sleep 1.5; key Escape'
run pack 'three; move 100 100; key p; move 100.5 100.5; move 100 100; sleep 1.5; shot pack-live; xdotool click 1; sleep 1.5; key Escape'
echo done
