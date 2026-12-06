#!/bin/sh
# Image Properties 補錄（D12A-68）：對話框的 Position X／Y 改值（第一次點擊後再點一次才會進入欄位）、屬性面板的 Width 欄位是否可編輯。
# 結果：/out/imgprops-pos.kicad_sch、/out/imgprops-width.kicad_sch 與截圖。執行方式同 rec-imageprops.sh，腳本換成 /t/rec-imageprops2.sh。
. /t/common.sh
fresh() { rm -rf /tmp/ctxdemo/imgp; mkdir -p /tmp/ctxdemo/imgp && cp /d/image.kicad_sch /tmp/ctxdemo/imgp/imgp.kicad_sch && echo '{}' > /tmp/ctxdemo/imgp/imgp.kicad_pro; }
dlg_origin() { T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v '^$' | head -1); $M tree "$T" /out/tmp-origin.txt >/dev/null 2>&1; hdr=$(head -1 /out/tmp-origin.txt); DX=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\1/p'); DY=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\2/p'); }
finish() { close_all; sleep 2; }
fresh; open_sch imgp; select_all; xdotool key e; sleep 2; dlg_origin
# 對話框一開啟焦點就在 Position X：直接全選輸入
xdotool key ctrl+a; xdotool type --delay 60 -- "-2000"; xdotool key Tab; xdotool key ctrl+a; xdotool type --delay 60 -- "-500"; sleep 0.5
import -window root /out/imgprops-pos-dlg.png
xdotool mousemove $((DX + 410 + 42)) $((DY + 436 + 17)) click 1; sleep 2
import -window root /out/imgprops-pos-after.png
xdotool key ctrl+s; sleep 3; cp /tmp/ctxdemo/imgp/imgp.kicad_sch /out/imgprops-pos.kicad_sch; finish
# 屬性面板 Width（面板第 291 列）
fresh; open_sch imgp; select_all
xdotool mousemove 190 291 click 1; sleep 0.7
import -window root /out/imgprops-width-click.png
xdotool type --delay 60 "200"; xdotool key Return; sleep 1
import -window root /out/imgprops-width.png
xdotool key ctrl+s; sleep 3; cp /tmp/ctxdemo/imgp/imgp.kicad_sch /out/imgprops-width.kicad_sch; finish
