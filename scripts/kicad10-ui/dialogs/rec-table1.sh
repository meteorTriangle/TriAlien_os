#!/bin/sh
# KiCad 10.0.8 原理圖表格編輯（D12A-68）第一階段：開啟含 3×3 表格的原理圖（格子 r<列>c<欄>），記錄選取一格、拖曳選多格、
# 右鍵選單（單格與多格）的樣子與選單內容（/out/tbl-*.png、/out/tbl-ctx-*.md）。
# 執行：docker run … -v $PWD/scripts/kicad10-ui:/rec:ro -v $PWD/scripts/kicad10-ui/dialogs:/t:ro -v /tmp/kdlg:/out … /t/rec-table1.sh
# 格子在畫面上的位置（Home 縮放後）：欄中心 x＝584／656／728，列中心 y＝318／334／350。
. /t/common.sh
mk tbl "$(python3 /t/tablegen.py 3 3)"
open_sch tbl
xdotool key Home; sleep 1.5
T="tbl — Schematic Editor"
c() { xdotool mousemove "$1" "$2" click 1; sleep 0.8; }
shot() { import -window root "/out/tbl-$1.png"; }
# 點一格
c 656 334; shot 1-click; $M canvas "$T" > /dev/null
# 右鍵
xdotool mousemove 656 334 click 3; sleep 1; shot 2-ctx; $M popup "$T" /out/tbl-ctx-cell.md "對一個表格儲存格按右鍵"; xdotool key Escape; sleep 0.5
# 拖曳選 r1c1～r2c2
xdotool key Escape; c 900 600
xdotool mousemove 560 316; xdotool mousedown 1; sleep 0.3; xdotool mousemove 600 325; sleep 0.3; xdotool mousemove 660 336; sleep 0.3; xdotool mouseup 1; sleep 1; shot 3-drag
xdotool mousemove 656 334 click 3; sleep 1; shot 4-ctx-multi; $M popup "$T" /out/tbl-ctx-multi.md "對拖曳選取的多個儲存格按右鍵"; xdotool key Escape; sleep 0.5
# 選整張表格：點邊框外還是 Select Table？先點格子再用選單
xdotool key Escape; c 656 334
xdotool mousemove 656 334 click 3; sleep 1; $M popupdo "Select Table"; sleep 1; shot 5-selecttable
