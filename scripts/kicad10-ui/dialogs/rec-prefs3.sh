#!/bin/sh
# KiCad 10.0.8 偏好設定的 Common 頁（初始頁）與頁面樹的位置探測（D12A-70）。
. /t/common.sh
open_sch symbol
xdotool key ctrl+comma; sleep 4
w=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3
eval "$(xdotool getwindowgeometry --shell "$w")"
echo "geom X=$X Y=$Y W=$WIDTH H=$HEIGHT"
$M tree Preferences /out/p3-initial.txt >/dev/null 2>&1; import -window root /out/p3-initial.png
python3 /t/combos.py Preferences 2>&1 | grep COMBO > /out/p3-choices.txt
