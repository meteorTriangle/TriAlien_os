#!/bin/sh
# KiCad 10.0.8：差分對佈線（Route Differential Pair，熱鍵 6，16-J1／J2）。routedemo `rules diff`：D_P／D_N 是 S4 (92.5,96)／
# (92.5,97) → T4 (112.5,96)／(112.5,97)（Default 類別：差分線寬 0.2、間距 0.25）；E+／E− 是 S5 (92.5,103)／(92.5,104) →
# T5 (112.5,103)／(112.5,104)（HS 類別：差分線寬 0.15、間距 0.2），中間有網路 X8 的通孔焊盤 P8 (102.5,103.5)。
# dp x y＝游標移到 (x,y) 按 6；之後同單線佈線：8 步滑到終點、截圖（-mid）、點擊固定。
# 執行方式：sh runrec.sh rec-pcb71.sh ["名稱 …"]
P=pcb71
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
dp() { move "$1" "$2"; xdotool key 6; sleep 1.2; }
mode() {
  menu "Route/Interactive Router Settings…"; dlg "$name-dlg" || return 0
  for c in "$@"; do press "$T" "$c"; done
  press "$T" OK
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
}

board rules diff
# 從 D_P 焊盤開始、往右佈到一半固定；從 D_N 開始；一路佈到 T4
run d0 "dp 92.5 96; frame d0-start; glide 92.5 96 104 96.5; frame d0-mid; click 104 96.5; key Escape; key Escape"
run dn "dp 92.5 97; glide 92.5 97 104 96.5; frame dn-mid; click 104 96.5; key Escape; key Escape"
run dfin "dp 92.5 96; glide 92.5 96 112.5 96.5; frame dfin-mid; click 112.5 96.5; key Escape; key Escape"
# 斜著走、兩段、雙擊、End 完成
run ddiag "dp 92.5 96; glide 92.5 96 100 100; frame ddiag-mid; click 100 100; key Escape; key Escape"
run dtwo "dp 92.5 96; glide 92.5 96 100 96.5; click 100 96.5; glide 100 96.5 104 100; frame dtwo-mid; click 104 100; key Escape; key Escape"
run dend "dp 92.5 96; glide 92.5 96 104 96.5; key End; frame dend-after; key Escape"
# HS 類別（E+／E−）：線寬、間距來自類別；往右碰到 P8 時繞過（預設 Walk around）；Highlight collisions
run dhs "dp 92.5 103; glide 92.5 103 100 103.5; frame dhs-mid; click 100 103.5; key Escape; key Escape"
run dobst "dp 92.5 103; glide 92.5 103 106 103.5; frame dobst-mid; click 106 103.5; key Escape; key Escape"
run dhl "mode 'Highlight collisions'; dp 92.5 103; glide 92.5 103 106 103.5; frame dhl-mid; click 106 103.5; key Escape; key Escape"
# V 放過孔對、繼續在 B.Cu 佈
run dvia "dp 92.5 96; glide 92.5 96 100 96.5; key v; frame dvia-v; click 100 96.5; glide 100 96.5 106 96.5; frame dvia-mid; click 106 96.5; key Escape; key Escape"
# 弧形轉角
run darc "dp 92.5 96; key ctrl+shift+w; glide 92.5 96 100 100; frame darc-mid; click 100 100; key Escape; key Escape"
# 右鍵選單（佈線中、待命時）
run dctx "dp 92.5 96; glide 92.5 96 100 96.5; ctx dctx; key Escape; key Escape"
# 起點不是差分對：空白處、X8 的焊盤
run dnone "move 100 92; key 6; dlg dnone-dlg; frame dnone-after; key Escape; ctx dnone-ctx 100 92; key Escape; key Escape"
run dnodp "move 102.5 103.5; key 6; dlg dnodp-dlg; key Escape; key Escape"
echo finished
