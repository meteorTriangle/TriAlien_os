#!/bin/sh
# KiCad 10.0.8：Common 頁「Show popup indicator when toggling settings with hotkeys」的彈窗長相（D12A-70）。
# 在原理圖按各個切換類快捷鍵，立刻截圖（/out/p5-<名稱>-<序號>.png）。
. /t/common.sh
open_sch symbol
xdotool mousemove 700 450; sleep 0.5
shots() { for i in 1 2 3; do import -window root "/out/p5-$1-$i.png"; sleep 0.5; done; sleep 1.5; }
xdotool key alt+1; sleep 0.25; shots grid1
xdotool key alt+2; sleep 0.25; shots grid2
xdotool key alt+4; sleep 0.25; shots gridcycle
xdotool key shift+s; sleep 0.25; shots snap
xdotool key shift+s; sleep 1
