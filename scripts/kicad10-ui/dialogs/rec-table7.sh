#!/bin/sh
# KiCad 10.0.8 表格儲存格屬性面板的 Text Properties 分組（要捲動面板才看得到）與文字框面板（比對）。
# 結果：/out/tbl7-*.png
. /t/common.sh
T="tbl — Schematic Editor"
mk tbl "$(python3 /t/tablegen.py 3 3)"; open_sch tbl; xdotool key Home; sleep 1.5
xdotool mousemove 656 334 click 1; sleep 0.8
xdotool mousemove 150 300; for i in 1 2 3 4 5 6 7 8; do xdotool click 5; sleep 0.2; done; sleep 0.5
import -window root /out/tbl7-cell-scrolled.png
# 面板拖寬不易，改點分組名稱把前三組收起來
xdotool mousemove 150 300; for i in 1 2 3 4 5 6 7 8; do xdotool click 4; sleep 0.2; done
for y in 137 159 181; do xdotool mousemove 40 $y; xdotool mousedown 1; sleep 0.2; xdotool mouseup 1; sleep 0.6; done
import -window root /out/tbl7-cell-collapsed.png
close_all
mk tbox '(text_box "Box text" (exclude_from_sim no) (at 90.17 95.25 0) (size 20.32 10.16) (margins 0.9525 0.9525 0.9525 0.9525) (stroke (width 0) (type solid)) (fill (type none)) (effects (font (size 1.27 1.27)) (justify left top)) (uuid "a0000000-0000-0000-0000-000000000007"))'
open_sch tbox; xdotool key Home; sleep 1.5
xdotool key ctrl+a; sleep 0.8
import -window root /out/tbl7-tbox.png
xdotool mousemove 150 300; for i in 1 2 3 4 5 6 7 8; do xdotool click 5; sleep 0.2; done; sleep 0.5
import -window root /out/tbl7-tbox-scrolled.png
close_all
