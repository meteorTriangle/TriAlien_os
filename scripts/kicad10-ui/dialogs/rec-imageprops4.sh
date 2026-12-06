#!/bin/sh
# Image Properties 的 Scale 驗證邊界（D12A-68）：對一組 Scale 值按 OK，記錄有沒有「too small／too large」錯誤與其文字（/out/imgscale-<值>.txt，
# 沒有錯誤時記錄屬性面板的 Scale／Width／Height）。執行方式同 rec-imageprops.sh，腳本換成 /t/rec-imageprops4.sh（會跑好幾分鐘）。
. /t/common.sh
fresh() { rm -rf /tmp/ctxdemo/imgp; mkdir -p /tmp/ctxdemo/imgp && cp /d/image.kicad_sch /tmp/ctxdemo/imgp/imgp.kicad_sch && echo '{}' > /tmp/ctxdemo/imgp/imgp.kicad_pro; }
dlg_origin() { T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v '^$' | head -1); $M tree "$T" /out/tmp-origin.txt >/dev/null 2>&1; hdr=$(head -1 /out/tmp-origin.txt); DX=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\1/p'); DY=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\2/p'); }
for v in ${VALUES:-0.05 0.02 0.01 0.005 0.001 -1 100 100000}; do
  fresh; open_sch imgp; select_all; xdotool key e; sleep 2; dlg_origin
  xdotool mousemove $((DX + 371 + 63)) $((DY + 126 + 17)) click 1; xdotool key ctrl+a; xdotool type --delay 40 -- "$v"
  xdotool mousemove $((DX + 410 + 42)) $((DY + 436 + 17)) click 1; sleep 2
  W2=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v '^Image Properties$' | grep -v '^$' | head -1)
  if [ -n "$W2" ]; then $M tree "$W2" /out/imgscale-$v.txt >/dev/null 2>&1; else echo "no error window ($W2)" > /out/imgscale-$v.txt; fi
  import -window root /out/imgscale-$v.png
  close_all
done
