#!/bin/sh
# KiCad 10.0.8 原理圖表格編輯（D12A-68）第五階段：框選整張表格（左→右、右→左）、Shift+點擊加選、拖曳儲存格（移動）、
# Ctrl+C／Ctrl+V 儲存格、Ctrl+X 儲存格、R 旋轉儲存格、Edit Table（Ctrl+E）的對話框內容、Select Column 後 Merge Cells。
# 結果：/out/tbl5-*.png／.kicad_sch／.txt。格子位置同 rec-table2.sh。
. /t/common.sh
T="tbl — Schematic Editor"
start() { mk tbl "$(python3 /t/tablegen.py 3 3)"; open_sch tbl; xdotool key Home; sleep 1.5; }
save() { xdotool key ctrl+s; sleep 3; cp /tmp/ctxdemo/tbl/tbl.kicad_sch "/out/tbl5-$1.kicad_sch"; }
box() { xdotool mousemove $1 $2; xdotool mousedown 1; sleep 0.3; xdotool mousemove $(( ($1+$3)/2 )) $(( ($2+$4)/2 )); sleep 0.3; xdotool mousemove $3 $4; sleep 0.3; xdotool mouseup 1; sleep 1; }
# 1. 框選整張表格：左→右（完全包住）
start
box 520 290 800 380
import -window root /out/tbl5-box-lr.png
# 2. 右→左（crossing）
xdotool mousemove 900 600 click 1; sleep 0.5
box 800 380 520 290
import -window root /out/tbl5-box-rl.png
# 3. Shift+點擊加選：先點 r1c1，再 Shift+點 r3c3
xdotool mousemove 900 600 click 1; sleep 0.5
xdotool mousemove 584 318 click 1; sleep 0.5; xdotool keydown shift; xdotool mousemove 728 350 click 1; xdotool keyup shift; sleep 0.8
import -window root /out/tbl5-shiftclick.png
# 4. 拖曳已選的 r3c3：往右下拖 +40,+40（移動？）
xdotool mousemove 728 350; xdotool mousedown 1; sleep 0.3; xdotool mousemove 748 370; sleep 0.3; xdotool mousemove 768 390; sleep 0.3; xdotool mouseup 1; sleep 1
import -window root /out/tbl5-drag.png
save drag
close_all
# 5. R 旋轉單格
start
xdotool mousemove 656 334 click 1; sleep 0.8; xdotool key r; sleep 1
import -window root /out/tbl5-rotate.png
save rotate
close_all
# 6. Ctrl+C 後 Ctrl+V：選 r2c2 複製，貼上
start
xdotool mousemove 656 334 click 1; sleep 0.8; xdotool key ctrl+c; sleep 0.5; xdotool key ctrl+v; sleep 1.5
xdotool mousemove 900 500; sleep 0.5; xdotool click 1; sleep 1
import -window root /out/tbl5-paste.png
save paste
close_all
# 7. Ctrl+X 單格
start
xdotool mousemove 656 334 click 1; sleep 0.8; xdotool key ctrl+x; sleep 1
import -window root /out/tbl5-cut.png
save cut
close_all
# 8. Ctrl+E（Edit Table…）：對話框內容
start
xdotool mousemove 656 334 click 1; sleep 0.8; xdotool key ctrl+e; sleep 2
grab_dialog tbl5-edittable
close_all
# 9. 選整欄後 Merge Cells
start
xdotool mousemove 656 334 click 3; sleep 1; $M popupdo "Select Column(s)"; sleep 1
xdotool mousemove 656 334 click 3; sleep 1; $M popupdo "Merge Cells"; sleep 1.5
import -window root /out/tbl5-mergecol.png
save mergecol
close_all
