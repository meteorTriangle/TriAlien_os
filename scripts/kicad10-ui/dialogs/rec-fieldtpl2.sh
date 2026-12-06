#!/bin/sh
# 欄位名稱範本的效果：新增範本、OK、再開 Symbol Properties 看欄位表；再開偏好設定看範本還在；刪除與取消。輸出 /out/ft2-*.png
. /t/common.sh
open_sch symbol
prefs() { xdotool key ctrl+comma; sleep 4; w=$(xdotool search --name "^Preferences$" | head -1); xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3; xdotool mousemove 110 284 click 1; sleep 3; }
shotg() { import -window root -crop 1160x200+226+20 +repage /out/ft2-$1.png; }
prefs
xdotool mousemove 238 817 click 1; sleep 1; xdotool type "MyField"; xdotool key Return; sleep 1
xdotool mousemove 1285 86 click 1; sleep 1
xdotool mousemove 238 817 click 1; sleep 1; xdotool type "Hidden2"; xdotool key Return; sleep 1
xdotool mousemove 1336 86 click 1; sleep 1
shotg 1-two
xdotool mousemove 1321 857 click 1; sleep 3       # OK
$M list > /out/ft2-windows.txt 2>&1
import -window root /out/ft2-2-after-ok.png
# 開 Symbol Properties（雙擊符號）
xdotool mousemove 855 460 click 1; sleep 0.5; xdotool key e; sleep 3
import -window root /out/ft2-3-symprops.png
$M list > /out/ft2-3-windows.txt 2>&1
xdotool mousemove 500 380; xdotool click 5 click 5 click 5 click 5 click 5; sleep 1
import -window root -crop 1020x330+190+260 +repage /out/ft2-3b-scrolled.png
xdotool mousemove 228 447 click 1; sleep 1.5
import -window root -crop 1020x330+190+260 +repage /out/ft2-3c-added.png
xdotool mousemove 1056 731 click 1; sleep 2     # Cancel
$M list > /out/ft2-3d-windows.txt 2>&1
prefs
shotg 4-reopen
xdotool mousemove 300 86 click 1; sleep 1; xdotool mousemove 345 817 click 1; sleep 1
shotg 5-delete-first
echo done
