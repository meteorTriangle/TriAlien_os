# 封裝編輯器編輯行為實驗的共用函式（rec-fpedit*.sh 用 `. /t/fpedit-lib.sh` 載入，D14-3）。
. /t/common.sh
SCALE=30.44
OX=761
OY=448
HEAD='(kicad_pcb (version 20260206) (generator "pcbnew") (generator_version "10.0") (general (thickness 1.6) (legacy_teardrops no)) (paper "A4") (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (9 "F.Adhes" user "F.Adhesive") (11 "B.Adhes" user "B.Adhesive") (13 "F.Paste" user) (15 "B.Paste" user) (5 "F.SilkS" user "F.Silkscreen") (7 "B.SilkS" user "B.Silkscreen") (1 "F.Mask" user) (3 "B.Mask" user) (17 "Dwgs.User" user "User.Drawings") (19 "Cmts.User" user "User.Comments") (21 "Eco1.User" user "User.Eco1") (23 "Eco2.User" user "User.Eco2") (25 "Edge.Cuts" user) (27 "Margin" user) (31 "F.CrtYd" user "F.Courtyard") (29 "B.CrtYd" user "B.Courtyard") (35 "F.Fab" user) (33 "B.Fab" user)) (setup (pad_to_mask_clearance 0)) (net 0 "")'
# 畫面座標（mm → px）：Zoom 8.59 時 30.44 px/mm，原點在 (761,448)
at() { awk -v x="$1" -v y="$2" -v s=$SCALE -v ox=$OX -v oy=$OY 'BEGIN{printf "%d %d", ox+s*x, oy+s*y}'; }
click() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.3; xdotool click 1; sleep 0.6; }
sclick() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.3; xdotool keydown shift; xdotool click 1; xdotool keyup shift; sleep 0.6; }
dclick() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.3; xdotool click --repeat 2 --delay 120 1; sleep 0.6; }
move() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.5; }
# 拖曳：KiCad 要看到數次游標移動才開始拖曳／框選（一次跳到終點會被當成單擊），所以分 8 步平滑移動
drag() { a=$(at "$1" "$2"); b=$(at "$3" "$4"); set -- $a $b; xdotool mousemove "$1" "$2"; sleep 0.3; xdotool mousedown 1; sleep 0.3
  for i in 1 2 3 4 5 6 7 8; do xdotool mousemove $(( $1 + ($3 - $1) * i / 8 )) $(( $2 + ($4 - $2) * i / 8 )); sleep 0.1; done
  sleep 0.4; xdotool mouseup 1; sleep 0.6; }
key() { xdotool key "$@"; sleep 0.8; }
shot() { import -window root "/out/fpedit-$1.png"; }
# 頂端工具列的按鈕（畫面座標）
TB_ROT_CCW="408 64"; TB_ROT_CW="441 64"; TB_MIR_V="473 64"; TB_MIR_H="505 64"
tb() { set -- $1; xdotool mousemove "$1" "$2"; sleep 0.3; xdotool click 1; sleep 1; }
# 主機忙時按鍵可能延遲送到別的視窗（例如 Ctrl+E 落進封裝編輯器、開出 Footprint Properties）：實驗開始前
# 若除了兩個編輯器還有別的視窗，按 Escape 關掉（最多三次），並記錄在 log。
nodialogs() {
  for _ in 1 2 3; do
    extra=$($M list 2>/dev/null | sed 's/^[a-z]* | //' | grep -v -- " — PCB Editor$\| — Footprint Editor$" | head -1)
    [ -z "$extra" ] && return 0
    echo "$1: 關掉殘留視窗：$extra" >&2
    w=$(xdotool search --name "^$extra\$" | head -1)
    [ -n "$w" ] && xdotool windowactivate --sync "$w" 2>/dev/null
    xdotool key Escape; sleep 1.5
  done
}
# 雙擊焊盤開 Pad Properties；沒開成就關掉殘留視窗再試一次（主機忙時第一次雙擊可能被當成兩次單擊）
padopen() {
  dclick "$1" "$2"
  waitdlg "Pad Properties" && return 0
  nodialogs retry
  dclick "$1" "$2"
  waitdlg "Pad Properties"
}
# 原點位置隨封裝外框與上方的提示列（「Editing … from board」，約 34 px 高）而變：由封裝編輯器畫在原點的
# X／Y 軸線（1 px 淺灰 #C2C2C2）找 OX、OY。畫布左邊兩欄（x=350、357）都亮、上下不亮的列是 X 軸；
# 畫布底部兩列（y=850、843）都亮、左右不亮的欄是 Y 軸。找不到（或不只一條）時保留預設值。
axes() {
  import -window root /tmp/ax.png 2>/dev/null || return 0
  thin() { awk '{ L[$1] = 1 } END { for (v in L) if (!((v - 1) in L) && !((v + 1) in L)) print v }' | sort; }
  for x in 350 357; do
    convert /tmp/ax.png -crop 1x776+$x+84 +repage txt:- 2>/dev/null | awk -F'[ ,:()]+' '!/^#/ { if ($3 > 150 && $4 > 150 && $5 > 150) print $2 + 84 }' | thin > /tmp/ax-c$x
  done
  for y in 850 843; do
    convert /tmp/ax.png -crop 840x1+341+$y +repage txt:- 2>/dev/null | awk -F'[ ,:()]+' '!/^#/ { if ($3 > 150 && $4 > 150 && $5 > 150) print $1 + 341 }' | thin > /tmp/ax-r$y
  done
  oy=$(comm -12 /tmp/ax-c350 /tmp/ax-c357); ox=$(comm -12 /tmp/ax-r850 /tmp/ax-r843)
  if [ "$(echo "$oy" | grep -c .)" = 1 ] && [ "$(echo "$ox" | grep -c .)" = 1 ]; then OX=$ox; OY=$oy; echo "$1: 原點 ($OX,$OY)" >&2
  else echo "$1: 找不到原點軸線（x: $(echo $ox) y: $(echo $oy)），用預設 ($OX,$OY)" >&2; fi
}
# run <名稱> <動作（shell 字串）> [封裝內容檔，預設 /tmp/T.fp]；環境變數 ONLY（空白分隔的名稱）限制要跑的實驗
run() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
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
  # CALIB=1：封裝大小不同時自動縮放倍率不同，依截圖中兩個已知焊盤重新換算 SCALE／OX／OY（見 calib.py）
  if [ -n "${CALIB:-}" ]; then import -window root /tmp/cal.png; eval "$(python3 /rec/calib.py /tmp/cal.png)"; echo "$name calib: $SCALE $OX $OY"; else axes "$name"; fi
  nodialogs "$name"
  eval "$2"
  shot "$name"
  xdotool key ctrl+s; sleep 3
  xdotool windowactivate --sync "$pw"; sleep 1
  xdotool key ctrl+s; sleep 3
  sed -n '/^\s*(footprint/,$p' /tmp/fp/$name/$name.kicad_pcb | sed 's/^\t\{0,2\}//' > "/out/fpedit-$name.txt"
  pkill -9 pcbnew; sleep 2
}
