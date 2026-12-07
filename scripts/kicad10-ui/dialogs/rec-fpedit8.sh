#!/bin/sh
# KiCad 10.0.8 封裝編輯器第八輪（D14-3）：弧的掃角方向（滑順移動 vs 一次跳過去）、繪圖時修飾鍵的效果、熱鍵啟動的圓與弧。
# 環境變數 ONLY 限制要跑的實驗。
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
# 與第三輪相同的工具列座標（rec-fpedit3.sh 設的 RT_*）
RT_PAD="1199 145"; RT_LINE="1199 217"; RT_ARC="1199 249"; RT_RECT="1199 281"; RT_CIRCLE="1199 313"; RT_POLY="1199 345"; RT_TEXT="1199 441"
# 沿著半徑 3 的圓滑順移動游標：arcsmooth <起始角> <結束角>（度，螢幕座標，正值是順時針），每 5 度一步
arcsmooth() { n=$(awk -v a=$1 -v b=$2 'BEGIN{d=b-a; if(d<0)d=-d; printf "%d", d/5}'); i=1
  while [ $i -le $n ]; do
    p=$(awk -v a=$1 -v b=$2 -v i=$i -v n=$n 'BEGIN{t=(a+(b-a)*i/n)*3.14159265/180; printf "%f %f", 3*cos(t), 3*sin(t)}')
    move $p; i=$((i+1)); done; }
run a-s90 'tb "$RT_ARC"; click 0 0; click 3 0; arcsmooth 0 90; click 0 3; key Escape; key Escape' /tmp/T3.fp
run a-sm90 'tb "$RT_ARC"; click 0 0; click 3 0; arcsmooth 0 -90; click 0 -3; key Escape; key Escape' /tmp/T3.fp
run a-s180 'tb "$RT_ARC"; click 0 0; click 3 0; arcsmooth 0 180; click -3 0; key Escape; key Escape' /tmp/T3.fp
run a-sm180 'tb "$RT_ARC"; click 0 0; click 3 0; arcsmooth 0 -180; click -3 0; key Escape; key Escape' /tmp/T3.fp
run a-s270 'tb "$RT_ARC"; click 0 0; click 3 0; arcsmooth 0 270; click 0 -3; key Escape; key Escape' /tmp/T3.fp
run a-s90back 'tb "$RT_ARC"; click 0 0; click 3 0; arcsmooth 0 90; arcsmooth 90 -90; click 0 -3; key Escape; key Escape' /tmp/T3.fp
run a-sm270 'tb "$RT_ARC"; click 0 0; click 3 0; arcsmooth 0 -270; click 0 3; key Escape; key Escape' /tmp/T3.fp
# 熱鍵啟動的圓與弧：每一步截圖，看熱鍵之後第一次點擊是什麼
run hk-circle2 'move 0 0; key ctrl+shift+c; shot hk-circle2-a; move 1 0; shot hk-circle2-b; click 2 0; shot hk-circle2-c; click 3 0; shot hk-circle2-d; key Escape; key Escape' /tmp/T3.fp
run hk-arc2 'move 0 0; key ctrl+shift+a; shot hk-arc2-a; move 2 0; shot hk-arc2-b; click 3 0; shot hk-arc2-c; move 0 -3; click 0 -3; shot hk-arc2-d; key Escape; key Escape' /tmp/T3.fp
# 繪圖時按住修飾鍵：Shift 沒有取消 45° 限制（第六輪 d-line-shift 終點仍是 (1,2)）；Ctrl、Ctrl+Shift 呢？
run d-line-ctrl 'tb "$RT_LINE"; click -3 2; xdotool keydown ctrl; move 1 3; sleep 0.5; shot d-line-ctrl-prev; xdotool click 1; sleep 0.6; xdotool keyup ctrl; key Escape; key Escape' /tmp/T3.fp
run d-line-cs 'tb "$RT_LINE"; click -3 2; xdotool keydown ctrl shift; move 1 3; sleep 0.5; shot d-line-cs-prev; xdotool click 1; sleep 0.6; xdotool keyup ctrl shift; key Escape; key Escape' /tmp/T3.fp
run d-rect-shift 'tb "$RT_RECT"; click -3 -2; xdotool keydown shift; move 3 1; sleep 0.5; shot d-rect-shift-prev; xdotool click 1; sleep 0.6; xdotool keyup shift; key Escape; key Escape' /tmp/T3.fp
run d-rect-ctrl 'tb "$RT_RECT"; click -3 -2; xdotool keydown ctrl; move 3 1; sleep 0.5; shot d-rect-ctrl-prev; xdotool click 1; sleep 0.6; xdotool keyup ctrl; key Escape; key Escape' /tmp/T3.fp
