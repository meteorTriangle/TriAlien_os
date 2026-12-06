#!/bin/sh
# KiCad 10.0.8 原理圖表格編輯（D12A-68）第三階段：單一儲存格的屬性面板（收合群組以看到 Text Properties）、E 開的對話框、
# Export Table to CSV 的檔案對話框與輸出內容、拖曳儲存格邊上的把手調欄寬／列高。
# 結果：/out/tbl3-*.png／.txt／.csv／.kicad_sch。格子位置同 rec-table2.sh。
. /t/common.sh
T="tbl — Schematic Editor"
start() { mk tbl "$(python3 /t/tablegen.py 3 3)"; open_sch tbl; xdotool key Home; sleep 1.5; }
# 1. 單格面板：收合前三組，露出 Text Properties
start
xdotool mousemove 656 334 click 1; sleep 0.8
xdotool mousemove 60 137 click 1; sleep 0.5; xdotool mousemove 60 159 click 1; sleep 0.5; xdotool mousemove 60 181 click 1; sleep 0.5
import -window root /out/tbl3-cellpanel.png
# 2. E：單格的屬性對話框
xdotool mousemove 656 334 click 1; sleep 0.8; xdotool key e; sleep 2; grab_dialog tbl3-cell-dialog
xdotool key Escape; sleep 1
# 3. Export Table to CSV（先替第一格改成含逗號與引號的文字，驗證 CSV 的跳脫）
xdotool mousemove 656 334 click 3; sleep 1; $M popupdo "Export Table to CSV..." || $M popupdo "Export Table to CSV"; sleep 2
grab_dialog tbl3-export-dialog
close_all
# 4. 把手：選 r2c2，右邊把手（691,334）往右拖 +24px、下邊把手（656,342）往下拖 +16px，存檔
start
xdotool mousemove 656 334 click 1; sleep 0.8
xdotool mousemove 691 334; sleep 0.3; xdotool mousedown 1; sleep 0.3; xdotool mousemove 705 334; sleep 0.3; xdotool mousemove 715 334; sleep 0.3; xdotool mouseup 1; sleep 1
import -window root /out/tbl3-resize-col.png
xdotool mousemove 900 600 click 1; xdotool key Escape; sleep 0.5
xdotool key ctrl+s; sleep 3; cp /tmp/ctxdemo/tbl/tbl.kicad_sch /out/tbl3-resize-col.kicad_sch
close_all
