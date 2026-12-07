#!/bin/sh
# KiCad 10.0.8 封裝編輯器的編輯行為（D14-3）：在 PCB 編輯器放一個只含幾個已知圖元的封裝，Ctrl+E 以封裝編輯器開啟，
# 用 xdotool 點選／按鍵／畫圖，Ctrl+S 存回電路板、再在 PCB 編輯器存檔，把存下來的封裝節點寫到 /out/fpedit-<實驗>.txt。
# 執行方式同 rec-fp.sh，腳本換成 /t/rec-fpedit.sh；只跑部分實驗：把實驗名稱當參數（如 `sh /t/rec-fpedit.sh rot-pad1`）。
# 畫布座標：Zoom 8.59（= 30.44 px/mm），原點在畫面 (761,448)；測試封裝上下左右對稱，所以每次開啟都一樣。
. /t/common.sh
SCALE=30.44
OX=761
OY=448
HEAD='(kicad_pcb (version 20260206) (generator "pcbnew") (generator_version "10.0") (general (thickness 1.6) (legacy_teardrops no)) (paper "A4") (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (9 "F.Adhes" user "F.Adhesive") (11 "B.Adhes" user "B.Adhesive") (13 "F.Paste" user) (15 "B.Paste" user) (5 "F.SilkS" user "F.Silkscreen") (7 "B.SilkS" user "B.Silkscreen") (1 "F.Mask" user) (3 "B.Mask" user) (17 "Dwgs.User" user "User.Drawings") (19 "Cmts.User" user "User.Comments") (21 "Eco1.User" user "User.Eco1") (23 "Eco2.User" user "User.Eco2") (25 "Edge.Cuts" user) (27 "Margin" user) (31 "F.CrtYd" user "F.Courtyard") (29 "B.CrtYd" user "B.Courtyard") (35 "F.Fab" user) (33 "B.Fab" user)) (setup (pad_to_mask_clearance 0)) (net 0 "")'
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_rect (start -5 3) (end 0 5) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_circle (center 0 0) (end 1.5 0) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
 )
FP
# 畫面座標（mm → px）
at() { awk -v x="$1" -v y="$2" -v s=$SCALE -v ox=$OX -v oy=$OY 'BEGIN{printf "%d %d", ox+s*x, oy+s*y}'; }
click() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.3; xdotool click 1; sleep 0.6; }
dclick() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.3; xdotool click --repeat 2 --delay 120 1; sleep 0.6; }
move() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.5; }
drag() { a=$(at "$1" "$2"); b=$(at "$3" "$4"); set -- $a $b; xdotool mousemove "$1" "$2"; sleep 0.3; xdotool mousedown 1; sleep 0.3; xdotool mousemove "$3" "$4"; sleep 0.5; xdotool mouseup 1; sleep 0.6; }
key() { xdotool key "$@"; sleep 0.8; }
shot() { import -window root "/out/fpedit-$1.png"; }
# 第 1 個參數：實驗名稱；第 2 個：要執行的動作（shell 字串）；第 3 個（選用）：封裝內容檔
run() {
  name=$1
  if [ "$#" -gt 3 ] || { [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; }; then return 0; fi
  fpf=${3:-/tmp/T.fp}
  mkdir -p /tmp/fp/$name
  { echo "$HEAD"; cat "$fpf"; echo ')'; } > /tmp/fp/$name/$name.kicad_pcb
  echo '{}' > /tmp/fp/$name/$name.kicad_pro
  pcbnew /tmp/fp/$name/$name.kicad_pcb >/dev/null 2>&1 &
  for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 5; setup_wizard; sleep 1
  pw=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$pw" 0 0 windowsize "$pw" 1400 900; sleep 2
  xdotool windowactivate --sync "$pw"; sleep 1
  xdotool mousemove 700 450 click 1; sleep 1
  xdotool key ctrl+a; sleep 1
  xdotool key ctrl+e; sleep 6
  fw=$(xdotool search --name " — Footprint Editor" | head -1)
  xdotool windowmove "$fw" 0 0 windowsize "$fw" 1400 900; sleep 3
  xdotool windowactivate --sync "$fw"; sleep 1
  xdotool mousemove 1100 700 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  eval "$2"
  shot "$name"
  xdotool key ctrl+s; sleep 3
  shot "$name-saved"
  xdotool windowactivate --sync "$pw"; sleep 1
  xdotool key ctrl+s; sleep 3
  sed -n '/^\s*(footprint/,$p' /tmp/fp/$name/$name.kicad_pcb | sed 's/^\t\{0,2\}//' > "/out/fpedit-$name.txt"
  pkill -9 pcbnew; sleep 2
}
# 對照：什麼都不做（確認存回電路板後的內容與格式）
run base ':'
# 旋轉：單一焊盤、線、矩形、圓、全部；R＝逆時針、Shift+R＝順時針
run rot-pad1 'click -4 0; key r'
run rot-pad2 'click 4 2; key r'
run rot-line 'click 0 -4; key r'
run rot-rect 'click -5 4; key r'
run rot-circle 'click 1.5 0; key r'
run rot-all 'key ctrl+a; key r'
run rotcw-line 'click 0 -4; key shift+r'
# 翻轉（F）：焊盤、線、全部
run flip-pad1 'click -4 0; key f'
run flip-pad2 'click 4 2; key f'
run flip-line 'click 0 -4; key f'
run flip-all 'key ctrl+a; key f'
# 鏡射（頂端工具列的按鈕：垂直鏡射、水平鏡射）
run mirv-pad1 'click -4 0; xdotool mousemove 473 64 click 1; sleep 1'
run mirh-pad1 'click -4 0; xdotool mousemove 505 64 click 1; sleep 1'
run mirh-all 'key ctrl+a; xdotool mousemove 505 64 click 1; sleep 1'
# 刪除、複製貼上、重複
run del-line 'click 0 -4; key Delete'
run dup-pad1 'click -4 0; key ctrl+d; key Escape'
run dup-line 'click 0 -4; key ctrl+d; key Escape'
run dup-pad1-click 'click -4 0; key ctrl+d; move -2 3; key Return'
run copypaste-pad1 'click -4 0; key ctrl+c; move 2 -2; key ctrl+v; click 2 -2'
# 移動：M 後移到新位置點一下；框選
run move-pad1 'click -4 0; key m; move -2 3; click -2 3'
run move-all 'key ctrl+a; key m; move 1 1; click 1 1'
run drag-pad1 'drag -4 0 -2 3'
