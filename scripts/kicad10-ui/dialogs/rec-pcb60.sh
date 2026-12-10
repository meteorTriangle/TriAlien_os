#!/bin/sh
# KiCad 10.0.8：x2t（rec-pcb52）的三段線頭是怎麼來的（16-B6），與 Optimize pad connections。closeup 板（沒有 rules）。
# x2t：從 U1.2 (93,96) 先往下滑到 U1.4 (93,100)（中間經過別的網路的 U1.3），再往右滑到 J1.2 (110,100)，KiCad 留下
# (93,96)→(95.5,96)→(99.5,100)→(110,100)。這裡在往右滑的途中停在不同的 x 就點擊，存檔看每個時候的線頭；
# 再用 Highlight collisions、Optimize pad connections 關掉各做一次。x3off：x3 的斜向軌跡，關掉 Optimize pad connections。
# 執行方式：sh runrec.sh rec-pcb60.sh ["名稱 …"]
P=pcb60
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
# mode <選項…>：開 Interactive Router Settings，依序按下選項，OK（同 rec-pcb56）
mode() {
  menu "Route/Interactive Router Settings…"; dlg "$name-dlg" || return 0
  for c in "$@"; do press "$T" "$c"; done
  $M tree "$T" "/out/$P-$name-set.txt" >/dev/null 2>&1
  press "$T" OK
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
}

board
run x2s97 "start 93 96; glide 93 96 93 100; glide 93 100 97 100; frame x2s97-mid; click 97 100; key Escape; key Escape"
run x2s99 "start 93 96; glide 93 96 93 100; glide 93 100 99 100; frame x2s99-mid; click 99 100; key Escape; key Escape"
run x2s100 "start 93 96; glide 93 96 93 100; glide 93 100 100 100; frame x2s100-mid; click 100 100; key Escape; key Escape"
run x2s103 "start 93 96; glide 93 96 93 100; glide 93 100 103 100; frame x2s103-mid; click 103 100; key Escape; key Escape"
# 不先往下：直接從 U1.2 往右下滑到 (103,100)
run x2dir "start 93 96; glide 93 96 103 100; frame x2dir-mid; click 103 100; key Escape; key Escape"
# Highlight collisions：同 x2t 的軌跡（往下時會碰到 U1.3）
run x2hl "mode 'Highlight collisions'; start 93 96; glide 93 96 93 100; glide 93 100 110 100; frame x2hl-mid; click 110 100; key Escape; key Escape"
# Optimize pad connections 關掉：同 x2t、x3
run x2off "mode 'Optimize pad connections'; start 93 96; glide 93 96 93 100; glide 93 100 110 100; frame x2off-mid; click 110 100; key Escape; key Escape"
run x3off "mode 'Optimize pad connections'; start 93 100; glide 93 100 100 106; frame x3off-mid; click 100 106; key Escape; key Escape"
echo finished
