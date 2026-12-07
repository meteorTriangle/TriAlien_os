#!/bin/sh
# KiCad 10.0.8 封裝編輯器的函式庫樹（D14-8）：篩選、展開、右鍵選單（函式庫列、封裝列）、齒輪選單、開啟封裝後的標題與 File 選單。
# 執行方式見 rec-fplib.sh（腳本換成 /t/rec-fplib2.sh）。
. /t/fplib-lib.sh
open_fpedit
$M dump "Footprint Editor" /out/fplib-menu-none.md >/dev/null 2>&1
# 篩選框
xdotool mousemove 110 117 click 1; sleep 0.5
xdotool type --delay 60 "demo"; sleep 2
shot tree-filter
xdotool key Down; sleep 0.5; shot tree-down
xdotool key Right; sleep 1; shot tree-expand
# 函式庫列的右鍵選單
xdotool key Up; sleep 0.5
xdotool mousemove 60 173 click 3; sleep 1.5
shot tree-lib-menu
$M popup "Footprint Editor" /out/fplib-tree-library.md '在封裝編輯器左側的函式庫樹中，對函式庫列（demo）按右鍵時的選單。'
xdotool key Escape; sleep 0.5
# 封裝列的右鍵選單（第一個子項目）
xdotool mousemove 80 198 click 3; sleep 1.5
shot tree-fp-menu
$M popup "Footprint Editor" /out/fplib-tree-footprint.md '在封裝編輯器左側的函式庫樹中，對封裝列（demo 的第一個封裝）按右鍵時的選單。'
xdotool key Escape; sleep 0.5
# 齒輪按鈕
xdotool mousemove 238 117 click 1; sleep 1.5
shot tree-gear
$M popup "Footprint Editor" /out/fplib-tree-gear.md '函式庫樹上方齒輪按鈕的選單。'
xdotool key Escape; sleep 0.5
# 雙擊開啟封裝
xdotool mousemove 80 198 click --repeat 2 --delay 120 1; sleep 4
shot loaded
$M list >&2
$M dump "Footprint Editor" /out/fplib-menu-loaded.md >/dev/null 2>&1
# 已開啟封裝的列再按右鍵
xdotool mousemove 80 198 click 3; sleep 1.5
$M popup "Footprint Editor" /out/fplib-tree-footprint-open.md '在封裝編輯器左側的函式庫樹中，對已開啟的封裝列按右鍵時的選單。'
xdotool key Escape; sleep 0.5
