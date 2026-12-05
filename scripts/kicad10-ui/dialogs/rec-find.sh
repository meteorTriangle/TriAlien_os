#!/bin/sh
# KiCad 10.0.8 原理圖的 Find（Ctrl+F）、Find and Replace（Ctrl+Alt+F）對話框與 Search 面板（Ctrl+G）。
# 控制項樹寫到 /out/<名稱>.txt 並截圖；示範圖是 properties/demo；掛上 -v <complex_hierarchy demo>:/proj:ro 時另截各分頁。
# 執行方式同 rec-sch.sh，腳本換成 /t/rec-find.sh。控制項樹複製到 web/packages/kicad-ui/kicad10/dialogs/find/。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 1
$M list > /out/windows.txt 2>&1
$M open " — Schematic Editor" "Edit/Find" || true; sleep 3
$M list >> /out/windows.txt 2>&1; import -window root /out/find.png
grab_dialog find || true
xdotool key Escape; sleep 2
$M open " — Schematic Editor" "Edit/Find and Replace" || true; sleep 3
$M list >> /out/windows.txt 2>&1; import -window root /out/replace.png
grab_dialog replace || true
xdotool key Escape; sleep 2
xdotool mousemove 800 450 click 1; sleep 1
xdotool key ctrl+g; sleep 3
$M tree "sp — Schematic Editor" /out/search.txt >/dev/null 2>&1 || true
import -window root /out/search.png

# Search 面板各分頁的欄位（表頭是自繪的，只能看截圖）：用有內容的 complex_hierarchy（掛在 /proj）
if [ -d /proj ]; then
  pkill -9 eeschema; sleep 2
  cp -r /proj /tmp/ch
  eeschema /tmp/ch/complex_hierarchy.kicad_sch >/dev/null 2>&1 &
  for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- "complex_hierarchy — Schematic Editor" && break; sleep 1; done
  sleep 5; setup_wizard; sleep 1
  w=$(xdotool search --name "complex_hierarchy — Schematic Editor" | head -1)
  xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
  xdotool windowactivate --sync "$w"; sleep 1
  xdotool mousemove 800 450 click 1; sleep 1
  xdotool key Escape ctrl+g; sleep 3
  # 拉高面板
  xdotool mousemove 850 725 mousedown 1 mousemove 850 450 mouseup 1; sleep 2
  y=$(( 450 + 62 ))
  for t in "symbols 389" "power 470" "text 538" "labels 604" "groups 681"; do
    set -- $t
    xdotool mousemove "$2" "$y" click 1; sleep 1.5
    import -window root "/out/tab-$1.png"
  done
fi
