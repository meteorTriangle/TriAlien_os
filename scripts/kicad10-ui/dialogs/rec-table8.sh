#!/bin/sh
# KiCad 10.0.8 表格（整張）屬性面板：捲動看 Table Properties 的全部列；Select Table 後、單格面板的欄位編輯（改 Column Width 看結果）。
. /t/common.sh
T="tbl — Schematic Editor"
mk tbl "$(python3 /t/tablegen.py 3 3)"; open_sch tbl; xdotool key Home; sleep 1.5
xdotool mousemove 656 334 click 3; sleep 1; $M popupdo "Select Table"; sleep 1
xdotool mousemove 150 300; for i in 1 2 3 4 5 6 7 8; do xdotool click 5; sleep 0.2; done; sleep 0.5
import -window root /out/tbl8-table-scrolled.png
close_all
