#!/bin/sh
# KiCad 10.0.8：既有的 tuning pattern（16-K2）。板子是 KiCad 存的 pcb74 t30（routedemo `rules tune` 的 L1 在 95.02～99.22 有
# 6 個蛇形、目標 30 mm），PREP 時從 /out 複製進來。選取、右鍵、E 改目標、Delete、Edit › Update All Tuning Patterns、Ctrl+Z。
# 執行方式：sh runrec.sh rec-pcb75.sh ["名稱 …"]
P=pcb75
. /t/pcbdraw-lib.sh
typ() { xdotool type --delay 80 "$1"; sleep 0.8; }
tl() { key ctrl+l; dlg "$name-dlg" || return 0; typ "$1"; key Return; }
tc() { move "$1" $(awk -v y="$2" 'BEGIN{print y - 0.5}'); move "$1" "$2"; click "$1" "$2"; }
mdrag() {
  set -- $(at "$1" "$2") $(at "$3" "$4")
  xdotool mousemove "$1" "$2"; sleep 0.5; xdotool mousedown 1; sleep 0.4
  awk -v a="$1" -v b="$2" -v c="$3" -v d="$4" 'BEGIN{for(i=1;i<=8;i++) printf "%d %d\n", a+(c-a)*i/8, b+(d-b)*i/8}' |
    while read -r sx sy; do xdotool mousemove "$sx" "$sy"; sleep 0.25; done
  sleep 0.8; shot "$name-mid"; xdotool mouseup 1; sleep 1.2
}
# tuned：KiCad 存過的 t30；sed：再改存檔（例如目標長度）
tuned() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" rules tune >/dev/null; cp /out/pcb74-t30.kicad_pcb \"/tmp/cu/\$name/closeup.kicad_pcb\"${1:+; sed -i '$1' \"/tmp/cu/\$name/closeup.kicad_pcb\"}"; }

tuned
# 點蛇形、點蛇形後面的直線（成員）、點 L1 前面不是成員的段
run sel "click 96.46 94.4; frame sel; key Escape"
run selstr "click 105 94; frame selstr; key Escape"
run seltrk "click 93.5 94; frame seltrk; key Escape"
run selctx "click 96.46 94.4; ctx selctx; key Escape"
# E：屬性對話框改目標 25；Delete
run seledit "click 96.46 94.4; key e; dlg seledit-dlg; key ctrl+a; typ 25; key Return; frame seledit-after; key Escape"
run seldel "click 96.46 94.4; key Delete; frame seldel-after"
# 按 7 時游標移到既有的蛇形上、點它
run tagain "move 105 95; key 7; move 105 94; frame tagain-hover; click 105 94; frame tagain-click; glide 105 94 108 94; frame tagain-mid; key Escape; key Escape"
# Update All Tuning Patterns：存檔的目標改成 25 後更新
tuned 's/(target_length 30)/(target_length 25)/'
run upd "menu 'Edit/Update All Tuning Patterns'; frame upd-after"
# 拉出蛇形後 Ctrl+Z
PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" rules tune >/dev/null"
run undo "move 95 94; key 7; tl 30; tc 95 94; glide 95 94 110 94; click 110 94; key Escape; key Escape; key ctrl+z; frame undo-after"
echo finished
