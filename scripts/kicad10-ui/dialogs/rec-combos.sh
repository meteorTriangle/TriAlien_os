#!/bin/sh
# 下拉選單的選項只在打開後才出現在 AT-SPI：逐一點開各對話框中可用的下拉選單並讀出選項（combos.py）。
# 輸出抄到 web/packages/kicad-ui/kicad10/dialogs/schematic/choices.txt。執行方式見 rec-sch.sh。
. /t/common.sh
for d in wire gline rect symbol unit text tbox; do
  open_sch $d; select_all; xdotool key e; sleep 3
  T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | head -1)
  python3 /t/combos.py "$T" 2>&1 | grep COMBO
  close_all
done
