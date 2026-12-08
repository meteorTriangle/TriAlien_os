#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的實際畫面（15-A）：開 KiCad 的示範電路板，截圖並讀控制項樹到 /out（pcb-<名稱>.png／.txt），
# 再依序點 Appearance 的 Layers／Objects／Nets 分頁（pcb-<名稱>-<分頁>.png／.txt）；第一塊板另外開 Preferences
# （Ctrl+,）截圖，找出 PCB Editor 各頁在頁面樹中的位置（頁面樹不在 AT-SPI 中，之後以座標點選）。
# 執行方式：sh runrec.sh rec-pcb.sh（容器內 /corpus 是 ~/kicad-corpus，唯讀；先複製到 /tmp）。
. /t/common.sh
open_pcb() { # <示範目錄> <板檔名（不含副檔名）>
  rm -rf "/tmp/pcb/$1" && mkdir -p /tmp/pcb && cp -r "/corpus/demos/$1" "/tmp/pcb/$1"
  pcbnew "/tmp/pcb/$1/$2.kicad_pcb" >/dev/null 2>&1 &
  PID=$!
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 8; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
}
tab() { # <名稱> <分頁>：點 Appearance 面板的分頁並記錄
  pos=$(grep "page tab '$2'" "/out/pcb-$1.txt" | grep -v hidden | sed -n 's/.*@\([0-9]*\),\([0-9]*\) \([0-9]*\)x\([0-9]*\).*/\1 \2 \3 \4/p' | head -1)
  [ -z "$pos" ] && { echo "no tab $2 in $1" >&2; return; }
  set -- "$1" "$2" $pos
  xdotool mousemove $(($3 + $5 / 2)) $(($4 + $6 / 2)) click 1; sleep 2
  t=$(echo "$2" | tr 'A-Z ' 'a-z-')
  import -window root "/out/pcb-$1-$t.png"
  $M tree " — PCB Editor" "/out/pcb-$1-$t.txt" >/dev/null 2>&1 || true
}
for b in pic_programmer:pic_programmer video:video microwave:microwave; do
  d=${b%%:*}; f=${b#*:}
  [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $d " && continue
  open_pcb "$d" "$f"
  $M list > "/out/pcb-$d-windows.txt" 2>&1
  import -window root "/out/pcb-$d.png"
  $M tree " — PCB Editor" "/out/pcb-$d.txt" >/dev/null 2>&1 || true
  for t in Objects Nets Layers; do tab "$d" "$t"; done
  if [ "$d" = pic_programmer ]; then
    xdotool mousemove 700 450 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
    xdotool key ctrl+comma; sleep 5
    pw=$(xdotool search --name "^Preferences$" | head -1)
    if [ -n "$pw" ]; then
      xdotool windowmove "$pw" 0 0 windowsize "$pw" 1380 860; sleep 3
      import -window root /out/pcb-prefs.png
      $M tree Preferences /out/pcb-prefs.txt >/dev/null 2>&1 || true
      xdotool key Escape; sleep 2
    fi
  fi
  kill -9 $PID 2>/dev/null; pkill -9 pcbnew; sleep 2
done
ls -la /out/pcb-* >&2
