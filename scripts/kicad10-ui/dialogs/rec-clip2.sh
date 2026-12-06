#!/bin/sh
# 把 /c/clip-ours-<種類>.txt（本專案複製出的文字）逐一貼進 KiCad 10.0.8 的空白原理圖，存檔到 /out/pasted-<種類>.kicad_sch，
# 檢查哪些種類 KiCad 不接受。執行：-v /tmp/clips:/c:ro 另外掛載，腳本換成 /t/rec-clip2.sh。
. /t/common.sh
for f in /c/clip-ours-*.txt; do
  k=$(basename "$f" .txt); k=${k#clip-ours-}
  rm -rf /tmp/ctxdemo/symbol; mk symbol ''
  open_sch symbol
  python3 /rec/xclip.py set "$f" &
  XC=$!
  sleep 1
  xdotool mousemove 700 500; sleep 0.5
  xdotool key ctrl+v; sleep 2
  xdotool click 1; sleep 1
  xdotool key ctrl+s; sleep 2
  cp /tmp/ctxdemo/symbol/symbol.kicad_sch /out/pasted-$k.kicad_sch
  kill $XC 2>/dev/null
  close_all
done
