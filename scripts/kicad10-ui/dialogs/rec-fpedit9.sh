#!/bin/sh
# KiCad 10.0.8 封裝編輯器第九輪（D14-3）：弧的第一次游標移動是「一次跳過去」時的方向。
# 第六輪：起點在 0°，一次跳到 +90°（螢幕下方）存成 −270°（繞過上方），一次跳到 −90° 存成 −90°，跳到 180° 存成 −180°；
# 第八輪：每 5° 一步滑順移到 +90° 存成 +90°。這一輪找出第一次跳多大時方向從順時針變成逆時針。環境變數 ONLY 限制要跑的實驗。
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
RT_ARC="1199 249"
jump() { run a-j$1 "tb \"\$RT_ARC\"; click 0 0; click 3 0; move $2 $3; click $2 $3; key Escape; key Escape" /tmp/T3.fp; }
jump 10 3 0.5
jump 18 3 1
jump 27 3 1.5
jump 34 3 2
jump 45 2 2
jump 63 1.5 3
jump 72 1 3
jump 80 0.5 3
jump m45 2 -2
