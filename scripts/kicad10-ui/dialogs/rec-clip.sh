#!/bin/sh
# 與 KiCad 桌面版剪貼簿互通：在 KiCad 10.0.8 全選複製，用 /rec/xclip.py 讀出剪貼簿文字到 /out/clip-kicad.txt；
# 若有 /t/clip-ours.txt（本專案複製出的文字），放進剪貼簿貼回 KiCad，存檔到 /out/clip-pasted.kicad_sch（貼進去的物件）。
# 執行方式同 rec-sch.sh，腳本換成 /t/rec-clip.sh。
. /t/common.sh
open_sch symbol
select_all
xdotool key ctrl+c; sleep 1
python3 /rec/xclip.py get > /out/clip-kicad.txt 2>/out/clip-err.txt || true
if [ -f /t/clip-ours.txt ]; then
  xdotool key Delete; sleep 1
  python3 /rec/xclip.py set /t/clip-ours.txt &
  sleep 1
  xdotool mousemove 700 500; sleep 0.5
  xdotool key ctrl+v; sleep 2
  xdotool click 1; sleep 1
  import -window root /out/clip-pasted.png
  xdotool key ctrl+s; sleep 2
  cp /tmp/ctxdemo/symbol/symbol.kicad_sch /out/clip-pasted.kicad_sch
fi
