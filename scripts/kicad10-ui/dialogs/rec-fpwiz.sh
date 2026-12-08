#!/bin/sh
# KiCad 10.0.8 封裝編輯器 File › Create Footprint…（封裝精靈，14-E）：打開後的視窗與精靈清單、選一個精靈後的參數表與預覽、
# 匯出到編輯器。每一步讀出所有視窗與控制項樹並截圖到 /out/fpwiz-*。
# 執行方式同 rec-fpdlg.sh（腳本換成 /t/rec-fpwiz.sh）。
. /t/fpdlg-lib.sh
step() { sleep 2; $M list > "/out/fpwiz-$1-windows.txt" 2>&1; import -window root "/out/fpwiz-$1.png"; }
treeall() { $M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -e ' — PCB Editor$' -e ' — Footprint Editor$' | while read -r t; do $M tree "$t" "/out/fpwiz-$1-$(echo "$t" | tr -c 'A-Za-z0-9\n' '_').txt" >/dev/null 2>&1; done; }
boot
$M open "Footprint Editor" "File/Create Footprint..." >/dev/null 2>&1 & sleep 6
step open; treeall open
# 精靈清單是第一個出現的對話框：按 Return 選第一個（清單有焦點時）或第一列
xdotool key Return; sleep 4
step pick; treeall pick
# 精靈視窗的選單（如果有）
w=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -i wizard | head -1)
[ -n "$w" ] && { $M tree "$w" /out/fpwiz-frame-tree.txt >/dev/null 2>&1; $M dump "$w" /out/fpwiz-frame-menus.txt >/dev/null 2>&1; }
echo finished >&2
