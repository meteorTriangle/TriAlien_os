#!/bin/sh
# KiCad 10.0.8 表格的右鍵選單（續）：已合併的單一儲存格（Unmerge Cells）、整張表格被選取時。
. /t/common.sh
T="tbl — Schematic Editor"
mk tbl "$(python3 /t/tablegen.py 3 3)"; open_sch tbl; xdotool key Home; sleep 1.5
# 整張表格：Select Table 後右鍵（點在表格上，仍是選取整張）
xdotool mousemove 656 334 click 3; sleep 1; $M popupdo "Select Table"; sleep 1
xdotool mousemove 656 334 click 3; sleep 1; $M popup "$T" /out/tbl-ctx-table.md "整張表格被選取時按右鍵"; xdotool key Escape; sleep 0.5
xdotool mousemove 900 600 click 1; sleep 0.5
# 合併 r1c1～r2c2 後對合併格按右鍵
xdotool mousemove 560 316; xdotool mousedown 1; sleep 0.3; xdotool mousemove 600 325; sleep 0.3; xdotool mousemove 660 336; sleep 0.3; xdotool mouseup 1; sleep 1
xdotool mousemove 584 318 click 3; sleep 1; $M popupdo "Merge Cells"; sleep 1.5
xdotool mousemove 900 600 click 1; sleep 0.5
xdotool mousemove 620 326 click 1; sleep 0.8
xdotool mousemove 620 326 click 3; sleep 1; $M popup "$T" /out/tbl-ctx-merged.md "對已合併的儲存格按右鍵"; xdotool key Escape; sleep 0.5
close_all
