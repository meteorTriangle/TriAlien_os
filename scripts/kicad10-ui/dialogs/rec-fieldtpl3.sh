#!/bin/sh
# 欄位名稱範本寫進符號的時機：Symbol Properties 按 OK 時，空的範本欄位會不會被存進檔案。輸出 /out/ft3-*.sch
. /t/common.sh
open_sch symbol
prefs() { xdotool key ctrl+comma; sleep 4; w=$(xdotool search --name "^Preferences$" | head -1); xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3; xdotool mousemove 110 284 click 1; sleep 3; }
prefs
xdotool mousemove 238 817 click 1; sleep 1; xdotool type "MyField"; xdotool key Return; sleep 1
xdotool mousemove 1285 86 click 1; sleep 1
xdotool mousemove 1336 86 click 1; sleep 1
xdotool mousemove 238 817 click 1; sleep 1; xdotool type "Hidden2"; xdotool key Return; sleep 1
xdotool mousemove 1321 857 click 1; sleep 3
F=/tmp/ctxdemo/symbol/symbol.kicad_sch
# A：不改欄位，直接 OK 並存檔
xdotool mousemove 855 460 click 1; sleep 0.5; xdotool key e; sleep 3
xdotool mousemove 1147 731 click 1; sleep 2
xdotool key ctrl+s; sleep 2
cp $F /out/ft3-a.sch
import -window root /out/ft3-a.png
# B：填 MyField 的值再 OK
xdotool mousemove 855 460 click 1; sleep 0.5; xdotool key e; sleep 3
xdotool mousemove 500 380; xdotool click 5 click 5 click 5 click 5 click 5; sleep 1
xdotool mousemove 400 375 click 1; sleep 0.5; xdotool type "abc"; xdotool key Return; sleep 1
import -window root -crop 1020x330+190+260 +repage /out/ft3-b-dialog.png
xdotool mousemove 1147 731 click 1; sleep 2
xdotool key ctrl+s; sleep 2
cp $F /out/ft3-b.sch
echo done
