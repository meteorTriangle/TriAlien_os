#!/bin/sh
# KiCad 10.0.8 原理圖的 Place Images（D12A-48）：選一張 30×20 的 PNG（檔案對話框 Ctrl+L 輸入路徑）、點一下放置、存檔，
# 複製到 /out/image.kicad_sch（image 節點格式的依據），並截圖放置前後。執行方式同 rec-sch.sh，腳本換成 /t/rec-image.sh。
. /t/common.sh
convert -size 30x20 xc:red /tmp/img.png
mk img ''
open_sch img
$M open "img — Schematic Editor" "Place/Place Images"; sleep 2.5
import -window root /out/image-dialog.png
$M list >&2
xdotool key ctrl+l; sleep 0.5; xdotool type --delay 40 /tmp/img.png; sleep 1; xdotool mousemove 1199 866 click 1; sleep 2
xdotool mousemove 600 400; sleep 1
import -window root /out/image-follow.png
xdotool click 1; sleep 1.5
import -window root /out/image-placed.png
xdotool key Escape; sleep 0.5
xdotool key ctrl+s; sleep 3
cp /tmp/ctxdemo/img/img.kicad_sch /out/image.kicad_sch
