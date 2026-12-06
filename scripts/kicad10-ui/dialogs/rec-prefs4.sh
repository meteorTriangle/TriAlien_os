#!/bin/sh
# KiCad 10.0.8 偏好設定 Common 頁各選項的效果（D12A-70）：快捷鍵切換的提示彈窗、工具列圖示大小（Small／Large）、
# 顯示捲軸、表格交替列顏色、圖示主題（Dark）。座標取自 p3-initial.txt（Common 頁的控制項樹，與畫面座標相同）。
. /t/common.sh
open_sch symbol
T="symbol — Schematic Editor"
snap() { import -window root "/out/p4-$1.png"; $M tree "$T" "/out/p4-$1.txt" >/dev/null 2>&1; }
snap base
# 快捷鍵切換（Ctrl+U 切換單位）的提示彈窗
xdotool mousemove 700 500; sleep 0.3
xdotool key ctrl+u; sleep 0.3; import -window root /out/p4-popup1.png; sleep 0.7; import -window root /out/p4-popup2.png; sleep 2; import -window root /out/p4-popup3.png
xdotool key ctrl+u; sleep 1
prefs() { xdotool key ctrl+comma; sleep 4; w=$(xdotool search --name "^Preferences$" | head -1); xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3; }
clk() { xdotool mousemove "$1" "$2" click 1; sleep 0.6; }
prefs
clk 370 566    # Toolbar icon size: Small
clk 246 395    # Show scrollbars in editors
clk 246 473    # Use alternating row colors in tables
import -window root /out/p4-prefs-changed.png
clk 1320 858   # OK
sleep 3; snap small
prefs; clk 531 566; clk 1320 858; sleep 3; snap large     # Large
prefs; clk 439 566; clk 405 535; clk 1320 858; sleep 3; snap dark   # Normal＋圖示主題 Dark
$M open "$T" "Preferences/Manage Symbol Libraries…" || $M open "$T" "Preferences/Manage Symbol Libraries..."; sleep 4
import -window root /out/p4-libtable.png
xdotool key Escape; sleep 1
