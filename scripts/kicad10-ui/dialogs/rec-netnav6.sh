#!/bin/sh
# Net Navigator 過濾字串的比對方式（萬用字元模式與正規表示式模式）。輸出 /out/nn6.png（每個過濾字串一格）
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
  convert /tmp/f/$n.png -gravity northwest -pointsize 13 -fill red -annotate +150+130 "[$2] $1" /tmp/f/$n.png
}
for f in 'net_a' 'ET_' '*NET_A' 'NET_A*' '*NET*' 'N*A' 'n?t_a' '?et_a' '/NET_A' 'NET_' 'gnd' 'R1' 'Root' 'unconnected'; do try "$f" W; done
# 切到 Regex 模式
xdotool mousemove 289 119 mousedown 1; sleep 0.4; xdotool mouseup 1; sleep 1; xdotool mousemove 330 160 click 1; sleep 1
import -window root /out/nn6-regexmode.png
for f in 'NET_[AB]' '^/NET' 'net_a$' 'NET.*' 'NET_A' '^GND$' 'R1'; do try "$f" R; done
convert /tmp/f/*.png -append /out/nn6.png
echo done
