#!/bin/sh
# KiCad 10.0.8 Page Settings 的 Drawing Sheet 檔案瀏覽按鈕（D12A-66）：按下去開哪個檔案對話框、標題與篩選。
# 視窗清單寫到 /out/wks-windows.txt，檔案對話框的控制項樹寫到 /out/wks-dialog.txt，截圖 /out/wks-*.png。執行方式同 rec-sch.sh，腳本換成 /t/rec-wks.sh。
. /t/common.sh
open_sch symbol
$M open "symbol — Schematic Editor" "File/Page Settings…" || $M open "symbol — Schematic Editor" "File/Page Settings..."; sleep 4
grab_dialog wks-page
hdr=$(head -1 /out/wks-page.txt); echo "$hdr" >&2
fx=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\1/p'); fy=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\2/p')
xdotool mousemove $((fx + 874 + 12)) $((fy + 70 + 12)) click 1; sleep 3
$M list > /out/wks-windows.txt 2>&1
import -window root /out/wks-click.png
for t in $(seq 1 1); do
  T=$(sed -n 's/^[a-z ]* | //p' /out/wks-windows.txt | grep -v -- ' — Schematic Editor$' | grep -v "^Page Settings" | grep -v '^$' | head -1)
  [ -n "$T" ] && $M tree "$T" /out/wks-dialog.txt >/dev/null 2>&1
done
