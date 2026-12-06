#!/bin/sh
# KiCad 10.0.8 原理圖表格編輯（D12A-68）第四階段：儲存格位址（訊息面板）、Export Table to CSV 的輸出（含逗號／引號／換行／文字變數／合併儲存格）、
# 合併後的儲存格選單（Unmerge Cells）與還原、Delete 鍵、拖曳下邊把手調列高。
# 結果：/out/tbl4-*.png／.csv／.kicad_sch／.md。格子位置同 rec-table2.sh（欄中心 x＝584／656／728，列中心 y＝318／334／350）。
. /t/common.sh
T="tbl — Schematic Editor"
gen() { python3 /t/tablegen.py 3 3 | sed 's/"r1c1"/"a,b"/; s/"r1c2"/"say \\"hi\\""/; s/"r2c1"/"two\\nlines"/; s/"r2c2"/"\${SHEETNAME}|\${#}"/'; }
start() { mk tbl "$(gen)"; open_sch tbl; xdotool key Home; sleep 1.5; }
save() { xdotool key ctrl+s; sleep 3; cp /tmp/ctxdemo/tbl/tbl.kicad_sch "/out/tbl4-$1.kicad_sch"; }
export_csv() {
  xdotool mousemove 584 318 click 3; sleep 1; $M popupdo "Export Table to CSV..." || return 1; sleep 2
  xdotool type --delay 30 -- "/tmp/ctxdemo/tbl/$1.csv"; sleep 0.5; xdotool key Return; sleep 2
  cp "/tmp/ctxdemo/tbl/$1.csv" "/out/tbl4-$1.csv" 2>/dev/null || echo "$1.csv 未產生" >&2
}
# 1. 各格的位址（訊息面板）：左上、右下、中間、右上
start
for pos in "584 318 r1c1" "728 350 r3c3" "728 318 r1c3" "584 350 r3c1"; do
  set -- $pos; xdotool mousemove $1 $2 click 1; sleep 0.8; import -window root "/out/tbl4-name-$3.png"
done
# 2. CSV 輸出（未合併）
xdotool mousemove 584 318 click 1; sleep 0.8
export_csv plain
# 3. 拖曳選 r1c1～r2c2 合併後：存檔、選合併格看面板與右鍵選單、匯出 CSV
xdotool mousemove 560 316; xdotool mousedown 1; sleep 0.3; xdotool mousemove 600 325; sleep 0.3; xdotool mousemove 660 336; sleep 0.3; xdotool mouseup 1; sleep 1
xdotool mousemove 584 318 click 3; sleep 1; $M popupdo "Merge Cells"; sleep 1.5
save merged
xdotool mousemove 900 600 click 1; sleep 0.5
xdotool mousemove 620 326 click 1; sleep 1; import -window root /out/tbl4-merged-sel.png
xdotool mousemove 620 326 click 3; sleep 1; $M popup > /out/tbl4-merged-ctx.txt 2>&1; import -window root /out/tbl4-merged-ctx.png; xdotool key Escape; sleep 0.5
export_csv merged
# 4. Unmerge Cells
xdotool mousemove 620 326 click 3; sleep 1; $M popupdo "Unmerge Cells" || echo "找不到 Unmerge Cells" >&2; sleep 1.5
import -window root /out/tbl4-unmerged.png
save unmerged
close_all
# 5. Delete 鍵（單格）
start
xdotool mousemove 656 334 click 1; sleep 0.8; xdotool key Delete; sleep 1.5
import -window root /out/tbl4-delete.png
save delete
close_all
# 6. 列高：下邊把手（656,342）往下拖 +16px
start
xdotool mousemove 656 334 click 1; sleep 0.8
xdotool mousemove 656 342; sleep 0.3; xdotool mousedown 1; sleep 0.3; xdotool mousemove 656 350; sleep 0.3; xdotool mousemove 656 358; sleep 0.3; xdotool mouseup 1; sleep 1
import -window root /out/tbl4-resize-row.png
xdotool mousemove 900 600 click 1; xdotool key Escape; sleep 0.5
save resize-row
close_all
# 7. 雙擊儲存格
start
xdotool mousemove 656 334 click 1; sleep 0.5; xdotool click --repeat 2 --delay 80 1; sleep 2
grab_dialog tbl4-dblclick
close_all
