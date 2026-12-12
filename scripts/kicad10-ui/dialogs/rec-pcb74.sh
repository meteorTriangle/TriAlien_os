#!/bin/sh
# KiCad 10.0.8：單線長度調校的蛇形（16-K1）。routedemo `rules tune`（見 rec-pcb73.sh）。Target Length 預設是空的，不會拉出蛇形，
# 所以先按 7、Ctrl+L 開 Tuning Pattern Properties 填目標長度（Enter＝OK），再點走線上的起點、8 步滑到終點、截圖（-mid）、點擊固定。
# tl <目標長度>：在 Tuning Pattern Properties 填目標長度；opts 的其他欄位用 Tab 移過去（順序見 pcb73-tset-dlg.txt）。
# 執行方式：sh runrec.sh rec-pcb74.sh ["名稱 …"]
P=pcb74
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
typ() { xdotool type --delay 80 "$1"; sleep 0.8; }
tl() { key ctrl+l; dlg "$name-dlg" || return 0; typ "$1"; key Return; }
# tc x y：調校工具要先看到游標下的走線（滑鼠移動過）才會開始，按 7 後原地點擊沒有作用（rec-pcb73 t0）：先移開再移回來點
tc() { move "$1" $(awk -v y="$2" 'BEGIN{print y - 0.5}'); move "$1" "$2"; click "$1" "$2"; }

board rules tune
# 目標 30：L1 從 95 拉到 110（長度夠）；目標 25；目標 100（不夠長）；只拉到 100
run t30 "move 95 94; key 7; tl 30; tc 95 94; frame t30-click; glide 95 94 110 94; frame t30-mid; click 110 94; frame t30-done; key Escape; key Escape"
run t25 "move 95 94; key 7; tl 25; tc 95 94; glide 95 94 110 94; frame t25-mid; click 110 94; key Escape; key Escape"
run t100 "move 95 94; key 7; tl 100; tc 95 94; glide 95 94 110 94; frame t100-mid; click 110 94; key Escape; key Escape"
run tshort "move 95 94; key 7; tl 30; tc 95 94; glide 95 94 100 94; frame tshort-mid; click 100 94; key Escape; key Escape"
# 從右往左；游標在線的上方
run trev "move 110 94; key 7; tl 30; tc 110 94; glide 110 94 95 94; frame trev-mid; click 95 94; key Escape; key Escape"
run tside "move 95 94; key 7; tl 30; tc 95 94; glide 95 94 110 93; frame tside-mid; click 110 93; key Escape; key Escape"
# 1–4：間距、振幅
run tkeys "move 95 94; key 7; tl 30; tc 95 94; glide 95 94 110 94; key 3; frame tkeys-3; key 4; key 4; frame tkeys-4; key 1; frame tkeys-1; key 2; key 2; frame tkeys-2; click 110 94; key Escape; key Escape"
# 有轉角的 L2
run tcorner "move 95 100; key 7; tl 30; tc 95 100; glide 95 100 110 103; frame tcorner-mid; click 110 103; key Escape; key Escape"
# Chamfer、Single-sided
run tchamf "move 95 94; key 7; key ctrl+l; dlg tchamf-dlg; typ 30; dlgclick 534 247; key Up; key Return; frame tchamf-set; key Return; tc 95 94; glide 95 94 110 94; frame tchamf-mid; click 110 94; key Escape; key Escape"
run tsingle "move 95 94; key 7; key ctrl+l; dlg tsingle-dlg; typ 30; press \"\$T\" Single-sided; frame tsingle-set; key Return; tc 95 94; glide 95 94 110 94; frame tsingle-mid; click 110 94; key Escape; key Escape"
echo finished
