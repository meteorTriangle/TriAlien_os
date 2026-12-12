#!/bin/sh
# KiCad 10.0.8：差分對長度與偏移調校的細節（16-L1，接 rec-pcb76）。routedemo `rules tune`（見 rec-pcb76.sh）。
# 差分對：目標 100（放不下，看振幅上限）、25、M 組（兩條不一樣長）、從 K_N 開始、游標在下方、Chamfer、Delete、E 改目標。
# 偏移：base line 很短、第一步就放得下（看 base_line_coupled）、在長的 M_P 上、目標 −0.5／0.5。
# 執行方式：sh runrec.sh rec-pcb77.sh ["名稱 …"]
P=pcb77
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
typ() { xdotool type --delay 80 "$1"; sleep 0.8; }
tl() { key ctrl+l; dlg "$name-dlg" || return 0; typ "$1"; key Return; }
# tla：先全選再填（偏移的欄位預設是 0）
tla() { key ctrl+l; dlg "$name-dlg" || return 0; key ctrl+a; typ "$1"; key Return; }
tc() { move "$1" $(awk -v y="$2" 'BEGIN{print y - 0.5}'); move "$1" "$2"; click "$1" "$2"; }

board rules tune
run dp100 "move 95 106.775; key 8; tl 100; tc 95 106.775; glide 95 106.775 110 106.775; frame dp100-mid; click 110 106.775; key Escape; key Escape"
run dp25 "move 95 106.775; key 8; tl 25; tc 95 106.775; glide 95 106.775 110 106.775; frame dp25-mid; click 110 106.775; key Escape; key Escape"
run dpm "move 95 110.275; key 8; tl 30; tc 95 110.275; glide 95 110.275 108 110.275; frame dpm-mid; click 108 110.275; key Escape; key Escape"
run dpn "move 95 107.225; key 8; tl 30; tc 95 107.225; glide 95 107.225 110 107.225; frame dpn-mid; click 110 107.225; key Escape; key Escape"
run dpdown "move 95 106.775; key 8; tl 30; tc 95 106.775; glide 95 106.775 110 108; frame dpdown-mid; click 110 108; key Escape; key Escape"
run dpchamf "move 95 106.775; key 8; key ctrl+l; dlg dpchamf-dlg; typ 30; dlgclick 534 247; key Up; key Return; key Return; tc 95 106.775; glide 95 106.775 110 106.775; frame dpchamf-mid; click 110 106.775; key Escape; key Escape"
run dpdel "move 95 106.775; key 8; tl 30; tc 95 106.775; glide 95 106.775 110 106.775; click 110 106.775; key Escape; key Escape; click 97 106.775; key Delete; frame dpdel-after"
run dpedit "move 95 106.775; key 8; tl 30; tc 95 106.775; glide 95 106.775 110 106.775; click 110 106.775; key Escape; key Escape; click 97 106.775; key e; dlg dpedit-dlg; key ctrl+a; typ 25; key Return; frame dpedit-after; key Escape"
run skshort "move 95 110.725; key 9; tc 95 110.725; glide 95 110.725 96.5 110.725; frame skshort-mid; click 96.5 110.725; key Escape; key Escape"
run skjump "move 95 110.725; key 9; tc 95 110.725; move 105 110.725; move 108 110.725; frame skjump-mid; click 108 110.725; key Escape; key Escape"
run skp "move 95 110.275; key 9; tc 95 110.275; glide 95 110.275 108 110.275; frame skp-mid; click 108 110.275; key Escape; key Escape"
run sktn "move 95 110.725; key 9; tla -0.5; tc 95 110.725; glide 95 110.725 108 110.725; frame sktn-mid; click 108 110.725; key Escape; key Escape"
run sktp "move 95 110.725; key 9; tla 0.5; tc 95 110.725; glide 95 110.725 108 110.725; frame sktp-mid; click 108 110.725; key Escape; key Escape"
echo finished
