#!/bin/sh
# KiCad 10.0.8：偏移調校的振幅上限（16-L1，接 rec-pcb77 skshort：M_N 只拉到 96.5、放不下，振幅停在上限 0.65）。
# 改 Maximum amplitude 2、網路類別的 diff_pair_gap 0.4、M_N 的線寬 0.3 各看一次；另外目標比現在短（7、8 都試）。
# 執行方式：sh runrec.sh rec-pcb78.sh ["名稱 …"]
P=pcb78
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null${SEDPRO:+; sed -i '$SEDPRO' \"/tmp/cu/\$name/closeup.kicad_pro\"}${SEDPCB:+; sed -i '$SEDPCB' \"/tmp/cu/\$name/closeup.kicad_pcb\"}"; }
typ() { xdotool type --delay 80 "$1"; sleep 0.8; }
tl() { key ctrl+l; dlg "$name-dlg" || return 0; typ "$1"; key Return; }
tc() { move "$1" $(awk -v y="$2" 'BEGIN{print y - 0.5}'); move "$1" "$2"; click "$1" "$2"; }

board rules tune
# Maximum amplitude 2（偏移對話框的欄位在 (814,142)）
run ska2 "move 95 110.725; key 9; key ctrl+l; dlg ska2-dlg; dlgclick 877 159; key ctrl+a; typ 2; key Return; tc 95 110.725; glide 95 110.725 96.5 110.725; frame ska2-mid; click 96.5 110.725; key Escape; key Escape"
# 目標比現在短：單線 15、差分對 15
run tlong "move 95 94; key 7; tl 15; tc 95 94; glide 95 94 110 94; frame tlong-mid; click 110 94; key Escape; key Escape"
run dplong "move 95 106.775; key 8; tl 15; tc 95 106.775; glide 95 106.775 110 106.775; frame dplong-mid; click 110 106.775; key Escape; key Escape"
SEDPRO='s/"diff_pair_gap": 0.25/"diff_pair_gap": 0.4/g' board rules tune
run skgap "move 95 110.725; key 9; tc 95 110.725; glide 95 110.725 96.5 110.725; frame skgap-mid; click 96.5 110.725; key Escape; key Escape"
SEDPRO='' SEDPCB='/net "M_N"/s/(width 0.2)/(width 0.3)/' board rules tune
run skw "move 95 110.725; key 9; tc 95 110.725; glide 95 110.725 96.5 110.725; frame skw-mid; click 96.5 110.725; key Escape; key Escape"
echo finished
