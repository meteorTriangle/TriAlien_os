#!/bin/sh
# KiCad 10.0.8 封裝編輯器第七輪（D14-3）：已選取的焊盤拖曳時的位移規則。第五輪看到游標從 (-6,0) 拖到 (-3,2)，焊盤落在 (-3.5,2.5)，
# 而起點偏移 (-0.3,+0.3) 時落在 (-3,2)；這輪逐步截圖，看焊盤在拖曳途中怎麼跟著游標。環境變數 ONLY 限制要跑的實驗。
. /t/fpedit-lib.sh
CALIB=1
cat > /tmp/T3.fp <<'FP'
 (footprint "lib:T3" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T3" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -6 0) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "3" smd rect (at 0 4) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))
 )
FP
# 逐步拖曳：每移動一步就截圖一次（<名稱>-s1 … -s8），最後放開滑鼠
dsteps() { n=$5; a=$(at "$1" "$2"); b=$(at "$3" "$4"); set -- $a $b; xdotool mousemove "$1" "$2"; sleep 0.3; xdotool mousedown 1; sleep 0.3
  for i in 1 2 3 4 5 6 7 8; do xdotool mousemove $(( $1 + ($3 - $1) * i / 8 )) $(( $2 + ($4 - $2) * i / 8 )); sleep 0.4; shot "$n-s$i"; done
  sleep 0.4; xdotool mouseup 1; sleep 0.6; }
run ds1 'click -6 0; dsteps -6 0 -3 2 ds1' /tmp/T3.fp
run ds2 'click -6 0; dsteps -6 0 -4 0 ds2' /tmp/T3.fp
run ds3 'click -6 0; dsteps -6 0 -6 2 ds3' /tmp/T3.fp
run ds4 'click -6 0; dsteps -5.7 0.3 -3 2 ds4' /tmp/T3.fp
run ds5 'click -6 0; dsteps -6.3 -0.3 -3 2 ds5' /tmp/T3.fp
run ds6 'click -6 0; dsteps -6 0 -3.3 2.3 ds6' /tmp/T3.fp
run ds7 'click -6 0; dsteps -6 0 -2.7 1.7 ds7' /tmp/T3.fp
run ds8 'click -6 0; dsteps -6 0 -5 0 ds8' /tmp/T3.fp
