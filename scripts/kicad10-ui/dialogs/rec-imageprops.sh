#!/bin/sh
# KiCad 10.0.8 原理圖 Image Properties 對話框（D12A-68）：開啟含一張 30×20 PNG（300 PPI）的原理圖，選取後按 E，
# 讀出控制項與截圖（imgprops-1），再逐一實測：改 Scale／位置後存檔（imgprops-scale.kicad_sch）、Convert to Greyscale（-grey）、
# 無效的 Scale（-bad0／-badtext）、屬性面板的 Transform Offset（-offset）。結果在 /out/imgprops-*。
# 執行：另掛 -v $PWD/web/packages/kicad-ui/kicad10/dialogs/draw:/d:ro，腳本換成 /t/rec-imageprops.sh。
. /t/common.sh
fresh() { rm -rf /tmp/ctxdemo/imgp; mkdir -p /tmp/ctxdemo/imgp && cp /d/image.kicad_sch /tmp/ctxdemo/imgp/imgp.kicad_sch && echo '{}' > /tmp/ctxdemo/imgp/imgp.kicad_pro; }
dlg_origin() { T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v '^$' | head -1); $M tree "$T" /out/tmp-origin.txt >/dev/null 2>&1; hdr=$(head -1 /out/tmp-origin.txt); DX=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\1/p'); DY=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\2/p'); }
start() { fresh; open_sch imgp; select_all; xdotool key e; sleep 2; dlg_origin; }
finish() { close_all; sleep 2; }
# 1. 對話框本身
start; import -window root /out/imgprops-1.png; cp /out/tmp-origin.txt /out/imgprops-1.txt; $M list >&2
# 2. Scale 2、Position X -2000，OK，存檔
xdotool mousemove $((DX + 89 + 188)) $((DY + 33 + 17)) click 1; xdotool key ctrl+a; xdotool type --delay 40 -- "-2000"
xdotool mousemove $((DX + 371 + 63)) $((DY + 126 + 17)) click 1; xdotool key ctrl+a; xdotool type --delay 40 "2"; sleep 0.5
import -window root /out/imgprops-scale-dlg.png
xdotool mousemove $((DX + 410 + 42)) $((DY + 436 + 17)) click 1; sleep 2
import -window root /out/imgprops-scale-after.png
xdotool key ctrl+s; sleep 3; cp /tmp/ctxdemo/imgp/imgp.kicad_sch /out/imgprops-scale.kicad_sch; finish
# 3. Convert to Greyscale，OK，存檔
start
xdotool mousemove $((DX + 326 + 85)) $((DY + 237 + 17)) click 1; sleep 1.5
import -window root /out/imgprops-grey-dlg.png; $M tree "$T" /out/imgprops-grey-dlg.txt >/dev/null 2>&1
xdotool mousemove $((DX + 410 + 42)) $((DY + 436 + 17)) click 1; sleep 2
xdotool key ctrl+s; sleep 3; cp /tmp/ctxdemo/imgp/imgp.kicad_sch /out/imgprops-grey.kicad_sch
import -window root /out/imgprops-grey-after.png; finish
# 4. 無效的 Scale：0
start
xdotool mousemove $((DX + 371 + 63)) $((DY + 126 + 17)) click 1; xdotool key ctrl+a; xdotool type --delay 40 "0"
xdotool mousemove $((DX + 410 + 42)) $((DY + 436 + 17)) click 1; sleep 2
import -window root /out/imgprops-bad0.png; $M list >&2
T2=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v '^$'); echo "after OK with 0: $T2" >&2
for t in $T2; do :; done
$M tree "$(echo "$T2" | head -1)" /out/imgprops-bad0.txt >/dev/null 2>&1
finish
# 5. 無效的 Scale：文字
start
xdotool mousemove $((DX + 371 + 63)) $((DY + 126 + 17)) click 1; xdotool key ctrl+a; xdotool type --delay 40 "abc"
xdotool mousemove $((DX + 410 + 42)) $((DY + 436 + 17)) click 1; sleep 2
import -window root /out/imgprops-badtext.png
T2=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v '^$'); echo "after OK with abc: $T2" >&2
$M tree "$(echo "$T2" | head -1)" /out/imgprops-badtext.txt >/dev/null 2>&1
finish
# 6. 屬性面板：Transform Offset X 100 mils、Scale 0.5
fresh; open_sch imgp; select_all
xdotool mousemove 190 247 click 1; sleep 0.5; xdotool type --delay 40 "100"; xdotool key Return; sleep 1
xdotool mousemove 190 225 click 1; sleep 0.5; xdotool type --delay 40 "0.5"; xdotool key Return; sleep 1
import -window root /out/imgprops-offset.png
xdotool key ctrl+s; sleep 3; cp /tmp/ctxdemo/imgp/imgp.kicad_sch /out/imgprops-offset.kicad_sch; finish
