#!/bin/sh
# KiCad 10.0.8 偏好設定的 Symbol Editor（Display Options／Grids／Editing Options／Colors／Toolbars）與
# Schematic Editor 的 Colors／Toolbars 頁（D12A-60）。頁面樹不在 AT-SPI 中，以座標點選（視窗固定 1400x900，y＝畫面座標−40）。
# 執行方式同 rec-grids.sh，腳本換成 /t/rec-symprefs.sh；控制項樹複製到 web/packages/kicad-ui/kicad10/dialogs/preferences/。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 1
xdotool mousemove 1300 820 click 1; sleep 0.5
xdotool key ctrl+comma; sleep 4
w=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3
eval "$(xdotool getwindowgeometry --shell "$w")"
page() { xdotool mousemove $((X + $2)) $((Y + $3)) click 1; sleep 3; $M tree Preferences "/out/$1.txt" >/dev/null 2>&1; import -window root "/out/$1.png"; }
# 原理圖：Colors 與 Toolbars（Schematic Editor 在畫面 y=158，子頁每列 21）
page sch-colors 98 202
page sch-toolbars 98 223
# 展開 Symbol Editor（畫面 y=137 的箭頭），子頁在 y=158 起
xdotool mousemove $((X + 17)) $((Y + 97)) click 1; sleep 2
page sym-display 98 119
page sym-grids 98 140
page sym-editing 98 161
page sym-colors 98 182
page sym-toolbars 98 203
