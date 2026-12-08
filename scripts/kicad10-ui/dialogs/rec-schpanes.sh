#!/bin/sh
# KiCad 10.0.8 原理圖編輯器左側面板（Properties、Schematic Hierarchy、Selection Filter）的版面與分隔條（sash）：
# 預設高度、上下拖曳分隔條後各面板的大小、最小高度、拖曳左側欄右緣改寬度。WebOS 的 Dock 分隔條（D12A-71 之後）照這裡核對。
# 第一步（不給 DRAGS）：讀主視窗的控制項樹（/out/schpanes-0.txt）並截圖；第二步給 DRAGS="x,y,dx,dy …"
# （視窗固定在 (0,0) 1400×900）：每一組從 (x,y) 按住拖到 (x+dx,y+dy) 放開，之後讀樹與截圖（schpanes-1…）。
# 執行方式同 rec-sch.sh，腳本換成 /t/rec-schpanes.sh。
. /t/common.sh
T='symbol — Schematic Editor'
snap() { $M tree "$T" "/out/schpanes-$1.txt" >/dev/null 2>&1; import -window root "/out/schpanes-$1.png"; }
open_sch symbol
snap 0
xdotool mousemove 700 450 click 1; sleep 0.5; xdotool key ctrl+a; sleep 1.5
snap 0sel
i=0
for d in ${DRAGS:-}; do
  i=$((i + 1))
  x=${d%%,*}; r=${d#*,}; y=${r%%,*}; r=${r#*,}; dx=${r%%,*}; dy=${r#*,}
  xdotool mousemove "$x" "$y"; sleep 0.4; xdotool mousedown 1; sleep 0.3
  xdotool mousemove "$((x + dx / 2))" "$((y + dy / 2))"; sleep 0.3
  xdotool mousemove "$((x + dx))" "$((y + dy))"; sleep 0.4; xdotool mouseup 1; sleep 1.5
  snap "$i"
done
close_all
echo finished >&2
