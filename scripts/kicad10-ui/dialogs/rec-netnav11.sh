#!/bin/sh
# Net Navigator 萬用字元過濾的驗證（假設：含 * 或 ? 時對整個網路名稱比對；否則子字串）。輸出 /out/nn11.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
xdotool mousemove 291 90 click 1; sleep 1
xdotool mousemove 291 405 click 1; sleep 1
mkdir -p /tmp/f
i=0
try() {
  i=$((i+1)); n=$(printf %02d $i)
  xdotool mousemove 100 118 click 1; sleep 0.3; xdotool key ctrl+a; xdotool type --delay 80 "$1"; sleep 2
  import -window root -crop 305x150+0+85 +repage /tmp/f/$n.png
  convert /tmp/f/$n.png -gravity northwest -pointsize 13 -fill red -annotate +150+130 "$1" /tmp/f/$n.png
}
for f in '/NET*' '/NET_?' 'GN*' 'gn*' '*_A' 'G?D' '*' '?' 'NET_A ' ' NET' '/'; do try "$f"; done
convert /tmp/f/*.png -append /out/nn11.png
echo done
