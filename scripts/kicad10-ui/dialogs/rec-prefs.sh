#!/bin/sh
# KiCad 10.0.8 偏好設定的 Mouse and Touchpad、Schematic Editor → Display Options／Editing Options 頁。
# 頁面樹不在 AT-SPI 中，以座標點選（視窗固定在 1400x900）；每頁存控制項樹 /out/<名稱>.txt 與截圖。
# 執行方式同 rec-sch.sh，腳本換成 /t/rec-prefs.sh。控制項樹複製到 web/packages/kicad-ui/kicad10/dialogs/preferences/。
. /t/common.sh
open_sch symbol
xdotool key ctrl+comma; sleep 4
w=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3
# xdotool 回報的視窗原點比畫面上的內容低一列（標題列算了兩次），所以下面的 y 是「畫面座標 − 40」
eval "$(xdotool getwindowgeometry --shell "$w")"
page() { xdotool mousemove $((X + $2)) $((Y + $3)) click 1; sleep 3; $M tree Preferences "/out/$1.txt" >/dev/null 2>&1; import -window root "/out/$1.png"; }
page mouse 100 13
page sch-display 98 139
page sch-editing 96 181
# Mouse and Touchpad 頁下拉選單的選項
page mouse 100 13
python3 /t/combos.py Preferences 2>&1 | grep COMBO > /out/mouse-choices.txt
