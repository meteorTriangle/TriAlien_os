#!/bin/sh
# KiCad 10.0.8：選取連線、取消佈線、刪除整條、切斷走線、清理走線（16-G1／G2）。
# routedemo `routed`（closeup 板加先佈好的四條，見 routedemo.py）：N1 三段共線 (93,94)→(98,94)→(103,94)→(110,94)；
# N2 (93,96)→(106,96)→(110,100)；N3 F 面 (93,98)→(97,98)→(103,104)、過孔 (103,104)、B 面 →(106,107)；N4 (93,100)→(96,103)→(110,103)。
# U（Select/Expand Connection）按一到三次後 Delete（看存檔就知道選了哪些）；Back（Unroute Segment）、右鍵 Unroute Selected、
# Shift+Del（Delete Full Track）、Break Track（選取工具與佈線工具的右鍵）；`routed dirty` 上讀 Tools › Cleanup Tracks & Vias。
# 執行方式：sh runrec.sh rec-pcb65.sh ["名稱 …"]
P=pcb65
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }

board routed
# U：選一段後按一、二、三次（畫面）；按一次、兩次後 Delete；從經過過孔的 N3 開始；從焊盤開始
run useg "click 100 94; frame useg-sel; key u; frame useg-u1; key u; frame useg-u2; key u; frame useg-u3; key Escape"
run udel1 "click 100 94; key u; key Delete"
run udel2 "click 100 94; key u; key u; key Delete"
run uvia1 "click 95 98; key u; frame uvia1-u; key Delete"
run uvia2 "click 95 98; key u; key u; frame uvia2-u; key Delete"
run upad "click 93 98; frame upad-sel; key u; frame upad-u; key u; frame upad-u2; key Escape"
# Back（Unroute Segment）：選一段；選 N3 的第一段
run back "click 100 94; key BackSpace; frame back-after"
run backvia "click 95 98; key BackSpace; frame backvia-after"
# 右鍵 Unroute Selected：一段、N3 的一段、封裝 U1
run unsel "click 100 94; ctxdo unsel 'Unroute Selected'; frame unsel-after"
run unselv "click 95 98; ctxdo unselv 'Unroute Selected'; frame unselv-after"
run unfp "click 93 95; ctxdo unfp 'Unroute Selected'; frame unfp-after"
# Shift+Del（Delete Full Track）
run delfull "click 95 98; key shift+Delete; frame delfull-after"
run delfull1 "click 100 94; key shift+Delete; frame delfull1-after"
# Break Track：選取工具在 (101,94) 按右鍵；佈線工具待命時；過孔上；之後再點一下（是不是要點位置）
run brk "ctxdo brk 'Break Track' 101 94; frame brk-after"
run brkr "tb 245; ctxdo brkr 'Break Track' 101.5 94; frame brkr-after; key Escape"
run brkv "ctxdo brkv 'Break Track' 103 104; frame brkv-after"
run brkc "ctxdo brkc 'Break Track' 101 94; frame brkc-1; click 105 94; frame brkc-2; key Escape"

board routed dirty
# Tools › Cleanup Tracks & Vias…：讀出對話框；預設選項直接 OK
run cln "menu 'Tools/Cleanup Tracks & Vias...'; dlg cln; key Escape"
run clnok "menu 'Tools/Cleanup Tracks & Vias...'; dlg clnok-dlg; key Return; frame clnok-after"
echo finished

# 第二輪（16-G2，看過 cln 之後）：Cleanup Tracks and Vias 722×556，七個 Actions 勾選框都預設不勾（選項會留到下一次開 KiCad，
# 所以每個實驗都用 opts 把九個勾選框設好：七個 Actions、Filter items by layer、Selected items only）；Build Changes (640,528)
# 之後同一個位置是 Update PCB。沒勾任何選項時也有「Remove duplicate track」（clnok-after）。
# opt <標籤> <0|1>：照 dlg 讀出的樹，狀態不同時點它
opt() {
  line=$(grep "check box '$1'" "$DLGTXT" | head -1)
  case "$line" in *"[checked"*) cur=1 ;; *) cur=0 ;; esac
  [ "$cur" = "$2" ] && return 0
  set -- $(echo "$line" | sed 's/.*@\([0-9]*\),\([0-9]*\) .*/\1 \2/')
  dlgclick $(($1 + 8)) $(($2 + 10))
}
opts() {
  opt 'Refill zones before and after cleanup' "$1"; opt 'Delete tracks connecting different nets' "$2"; opt 'Delete redundant vias' "$3"
  opt 'Delete vias connected on only one layer' "$4"; opt 'Merge co-linear tracks' "$5"; opt 'Delete tracks unconnected at one end' "$6"
  opt 'Delete tracks fully inside pads' "$7"; opt 'Filter items by layer:' "$8"; opt 'Selected items only' "$9"
}
# cl <名稱> <九個 0/1>：開對話框、設選項、Build Changes（讀出清單）、Update PCB
cl() { n=$1; shift; echo "menu 'Tools/Cleanup Tracks & Vias...'; dlg $n-0; opts $*; dlg $n-set; dlgclick 640 528; dlg $n-list; dlgclick 640 528; frame $n-after"; }
board routed dirty
run cl0 "$(cl cl0 0 0 0 0 0 0 0 0 0)"
run clnets "$(cl clnets 0 1 0 0 0 0 0 0 0)"
run clvias "$(cl clvias 0 0 1 0 0 0 0 0 0)"
run clone "$(cl clone 0 0 0 1 0 0 0 0 0)"
run clmerge "$(cl clmerge 0 0 0 0 1 0 0 0 0)"
run cldang "$(cl cldang 0 0 0 0 0 1 0 0 0)"
run clpads "$(cl clpads 0 0 0 0 0 0 1 0 0)"
run clall "$(cl clall 0 1 1 1 1 1 1 0 0)"
# 只清 F.Cu（層下拉預設 F.Cu）；只清選取的（先點 N4 和 N3 交叉的那段 (105,103)；N1 (100,94) 有兩段重疊，會跳出 Clarify Selection）
run cllayer "$(cl cllayer 0 1 1 1 1 1 1 1 0)"
run clsel "click 105 103; $(cl clsel 0 1 1 1 1 1 1 0 1)"
# 最後把選項都關掉（之後的錄製從預設開始）
run clreset "menu 'Tools/Cleanup Tracks & Vias...'; dlg clreset-0; opts 0 0 0 0 0 0 0 0 0; dlg clreset-set; key Escape"
echo finished2
