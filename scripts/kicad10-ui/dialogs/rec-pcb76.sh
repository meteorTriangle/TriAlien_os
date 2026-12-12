#!/bin/sh
# KiCad 10.0.8：差分對長度調校（Route › Tune Length of a Differential Pair，熱鍵 8）與偏移調校（Tune Skew of a Differential
# Pair，熱鍵 9），16-L1。routedemo `rules tune`：K_P／K_N S6 (92.5,106.5)／(92.5,107.5) → T6，平行段 y=106.775／107.225
# （x 93.675001～111.325，兩條一樣長）；M_P／M_N S7 → T7，平行段 y=110.275／110.725，M_N 的 T7 焊盤往左 1 mm，短 1 mm。
# tl <值>：Ctrl+L 在對話框的第一欄（焦點）填值、Enter；tc x y：先移開再移回來點（rec-pcb74）。
# 執行方式：sh runrec.sh rec-pcb76.sh ["名稱 …"]
P=pcb76
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
typ() { xdotool type --delay 80 "$1"; sleep 0.8; }
tl() { key ctrl+l; dlg "$name-dlg" || return 0; typ "$1"; key Return; }
tc() { move "$1" $(awk -v y="$2" 'BEGIN{print y - 0.5}'); move "$1" "$2"; click "$1" "$2"; }

board rules tune
# 待命：按 8 在 K_P 上（提亮、小框）、Length Tuning Settings、右鍵
run dpidle "move 97 106.275; key 8; move 97 106.775; frame dpidle-hover; key ctrl+l; dlg dpidle-dlg; key Escape; ctx dpidle-ctx; key Escape"
# 目標 30：在 K_P 上從 95 拉到 110，固定後點蛇形看選取
run dp30 "move 95 106.775; key 8; tl 30; tc 95 106.775; frame dp30-click; glide 95 106.775 110 106.775; frame dp30-mid; ctx dp30-ctx; click 110 106.775; frame dp30-done; key Escape; key Escape; click 97 106.775; frame dp30-sel; key Escape"
# 偏移：待命（M_N 上）、對話框
run skidle "move 97 110.225; key 9; move 97 110.725; frame skidle-hover; key ctrl+l; dlg skidle-dlg; key Escape; key Escape"
# 偏移：在短的 M_N 上拉（不改設定）
run sk0 "move 95 110.725; key 9; tc 95 110.725; frame sk0-click; glide 95 110.725 108 110.725; frame sk0-mid; click 108 110.725; frame sk0-done; key Escape; key Escape; click 97 110.725; frame sk0-sel; key Escape"
# 8 在單線 L1 上
run dpl1 "move 95 93.5; key 8; tc 95 94; frame dpl1-click; glide 95 94 110 94; frame dpl1-mid; click 110 94; key Escape; key Escape"
echo finished
