#!/bin/sh
# KiCad 10.0.8 封裝精靈補錄（14-E）：rec-fpwiz.sh 的 Return 沒有選到精靈。這次在 Footprint Generators 清單雙擊 SOIC、
# 截取精靈視窗（參數頁、參數表、訊息、預覽）、切到第二頁、把 pad count 改成 25（錯誤）、改回 8 後按工具列最後一個按鈕
# 匯出到封裝編輯器。每一步讀出所有視窗與控制項樹並截圖到 /out/fpwiz2-*。執行方式同 rec-fpwiz.sh。
. /t/fpdlg-lib.sh
step() { sleep 2; $M list > "/out/fpwiz2-$1-windows.txt" 2>&1; import -window root "/out/fpwiz2-$1.png"; }
treeall() { $M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -e ' — PCB Editor$' -e ' — Footprint Editor$' | while read -r t; do $M tree "$t" "/out/fpwiz2-$1-$(echo "$t" | tr -c 'A-Za-z0-9\n' '_').txt" >/dev/null 2>&1; done; }
boot
$M open "Footprint Editor" "File/Create Footprint..." >/dev/null 2>&1 & sleep 6
# 清單第 9 列是 SOIC（rec-fpwiz 的截圖：列高 25 px，第 1 列在 y=250）
xdotool mousemove 450 450 click --repeat 2 --delay 120 1; sleep 5
step soic; treeall soic
# 第二頁（左上的頁籤表第 2 列）
xdotool mousemove 25 108 click 1; sleep 2
step body; treeall body
xdotool mousemove 25 84 click 1; sleep 2
# pad count 的 Value 格（參數表第 1 列）：改成 25 → 錯誤
xdotool mousemove 200 105 click 1; sleep 0.5; xdotool mousemove 200 105 click 1; sleep 1
xdotool key ctrl+a; xdotool type --delay 60 25; xdotool key Return; sleep 3
step err; treeall err
xdotool mousemove 200 105 click 1; sleep 0.5; xdotool mousemove 200 105 click 1; sleep 1
xdotool key ctrl+a; xdotool type --delay 60 8; xdotool key Return; sleep 3
step ok8; treeall ok8
# 匯出（工具列最後一個按鈕）
xdotool mousemove 313 37 click 1; sleep 5
step export; treeall export
$M list >&2
echo finished >&2
