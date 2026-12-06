#!/bin/sh
# Hovered items（續）：超連結文字的 hover（底線）在什麼條件下出現。輸出 /out/hov4-*.png
. /t/common.sh
python3 /t/hovgen.py /tmp/ctxdemo
open_sch hov
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
sh_() { import -window root -crop 200x60+520+260 +repage PNG24:/out/hov4-$1.png; }
xdotool mousemove 1200 700; sleep 1
xdotool mousemove 607 288; sleep 3; sh_ a-direct
xdotool mousemove 609 289; sleep 0.3; xdotool mousemove 611 288; sleep 3; sh_ b-wiggle
xdotool keydown ctrl; sleep 2; sh_ c-ctrl-down
xdotool keyup ctrl; sleep 2; sh_ d-ctrl-up
xdotool mousemove 900 700; sleep 1; xdotool mousemove 610 289; sleep 3; sh_ e-reenter
xdotool mousemove 900 700; sleep 1; xdotool keydown ctrl; xdotool mousemove 610 289; sleep 3; sh_ f-ctrl-move
xdotool keyup ctrl; sleep 2; sh_ g-ctrl-up2
xdotool mousemove 900 700; sleep 2; sh_ h-away
echo done
