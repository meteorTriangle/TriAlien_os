# PCB 編輯器繪圖實驗的共用函式（rec-pcb9.sh 等用 `. /t/pcbdraw-lib.sh` 載入，15-D）。
# 每個實驗重新產生 closeup 板（pcbdemo.py）、開 pcbnew（1400×900）、Home（Zoom 7.91），
# 板座標 (X, Y) mm 在螢幕上是 (660 + (X − 100)·28.3, 312 + (Y − 95)·28.3)（rec-pcb3 量的），格點 0.5 mm。
# 板上空白處：A 區 X 90.5–98、Y 90.5–94（CLOSEUP 字的左邊），B 區 X 108–114.5、Y 90.5–94。
. /t/common.sh
# 輸出檔名的前綴（rec-pcb9 用 pcb9、rec-pcb10 用 pcb10）
P=${P:-pcb9}
at() { awk -v x="$1" -v y="$2" 'BEGIN{printf "%d %d", 660 + (x - 100) * 28.3 + 0.5, 312 + (y - 95) * 28.3 + 0.5}'; }
click() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1; }
dclick() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click --repeat 2 --delay 120 1; sleep 1; }
move() { set -- $(at "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.6; }
key() { xdotool key "$@"; sleep 1; }
shot() { import -window root "/out/$P-$1.png"; }
# 佈線用（15-I 起）：游標從 (x0,y0) 分 8 步滑到 (x1,y1)（路由器依滑鼠軌跡決定姿態）；start＝移到 (x,y) 按 X；
# frame＝截圖並讀出編輯器的元件樹。web/apps/pcb-editor/testing/route-replay.ts 照同樣的步驟重播。
glide() {
  awk -v a="$1" -v b="$2" -v c="$3" -v d="$4" 'BEGIN{for(i=1;i<=8;i++){x=a+(c-a)*i/8;y=b+(d-b)*i/8; printf "%d %d\n", 660+(x-100)*28.3+0.5, 312+(y-95)*28.3+0.5}}' |
    while read -r sx sy; do xdotool mousemove "$sx" "$sy"; sleep 0.25; done
  sleep 1
}
start() { move "$1" "$2"; xdotool key x; sleep 1.2; }
frame() { $M tree " — PCB Editor" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
# 右鍵選單（16-0）：ctx <名稱> [x y]＝在 (x,y)（省略時在游標處）按右鍵，選單寫成 /out/$P-<名稱>.md 並截圖，Esc 關掉；
# ctxdo <名稱> <選單路徑> [x y]＝同樣讀出後執行其中一項（路徑用 / 分隔子選單）。
ctx() {
  [ -n "${3:-}" ] && move "$2" "$3"
  xdotool click 3; sleep 1.5
  $M popup "PCB Editor" "/out/$P-$1.md" "${CTXNOTE:-}" >&2 || echo "$1: 沒有右鍵選單" >&2
  shot "$1"; xdotool key Escape; sleep 1
}
ctxdo() {
  [ -n "${4:-}" ] && move "$3" "$4"
  xdotool click 3; sleep 1.5
  $M popup "PCB Editor" "/out/$P-$1.md" "${CTXNOTE:-}" >&2 || echo "$1: 沒有右鍵選單" >&2
  shot "$1"; $M popupdo "$2" >&2 || { echo "$1: 找不到 $2" >&2; xdotool key Escape; }; sleep 1.5
}
# 右側工具列（x=1138）
RT_ZONE=340; RT_RULE=372; RT_LINE=413; RT_ARC=445; RT_RECT=477; RT_CIRCLE=509; RT_POLY=541; RT_BEZIER=573
RT_TEXT=637; RT_TBOX=669; RT_TABLE=701; RT_DIM=733; RT_BARCODE=765
tb() { xdotool mousemove 1138 "$1"; sleep 0.4; xdotool click 1; sleep 1; xdotool mousemove 760 600; sleep 0.5; }
# Appearance › Layers 的列（點名稱就是作用層）
L_FCU=189; L_BCU=243; L_FSILK=333; L_FMASK=369; L_DWGS=405; L_EDGE=477
layer() { xdotool mousemove 1250 "$1"; sleep 0.3; xdotool click 1; sleep 1; xdotool mousemove 760 600; sleep 0.5; }
menu() { $M open " — PCB Editor" "$1" >&2; sleep 1.5; }
press() { $M press "$1" "$2" >&2; sleep 1.5; }
# 等編輯器以外的新視窗（對話框），讀出控制項並截圖到 /out/$P-$1
dlg() {
  T=''
  for _ in $(seq 30); do
    T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — PCB Editor$' | grep -v '^$' | head -1)
    [ -n "$T" ] && break; sleep 0.5
  done
  sleep 1.5
  if [ -z "$T" ]; then echo "$1: no dialog" >&2; shot "$1"; return 1; fi
  echo "$1: $T" >&2
  $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1
  DLGTXT="/out/$P-$1.txt"
  shot "$1"
}
# 點選物件後按 E，讀出屬性對話框，Escape 關掉
props() { key Escape; click "$1" "$2"; key e; dlg "$3"; key Escape; }
nodialogs() {
  for _ in 1 2 3; do
    extra=$($M list 2>/dev/null | sed 's/^[a-z]* | //' | grep -v -- " — PCB Editor$" | grep -v '^$' | head -1)
    [ -z "$extra" ] && return 0
    echo "$1: 關掉殘留視窗：$extra" >&2
    w=$(xdotool search --name "^$extra\$" | head -1)
    [ -n "$w" ] && xdotool windowactivate --sync "$w" 2>/dev/null
    xdotool key Escape; sleep 1.5
  done
}
save() { nodialogs "$1"; xdotool key ctrl+s; sleep 3; setup_wizard; cp "/tmp/cu/$1/closeup.kicad_pcb" "/out/$P-$1.kicad_pcb"; }
# run <名稱> <動作>；環境變數 ONLY（空白分隔）限制要跑的實驗。動作結束後存檔，複製成 /out/$P-<名稱>.kicad_pcb
run() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
  rm -rf "/tmp/cu/$name"; mkdir -p "/tmp/cu/$name"
  python3 /rec/pcbdemo.py "/tmp/cu/$name" >/dev/null
  # PREP：產生板子之後再改（例如 pcbpatch.py 插入特製的走線）；檔案在 /tmp/cu/$name/closeup.kicad_pcb
  [ -n "${PREP:-}" ] && eval "$PREP"
  [ -f "/out/$P-orig.kicad_pcb" ] || cp "/tmp/cu/$name/closeup.kicad_pcb" "/out/$P-orig.kicad_pcb"
  pcbnew "/tmp/cu/$name/closeup.kicad_pcb" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 6; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  xdotool key Home; sleep 3
  nodialogs "$name"
  eval "$2"
  # 實驗中已用同一個名稱截過圖（例如 dlg settings）時不要蓋掉，結尾的畫面另存成 <名稱>-final
  if [ "/out/$P-$name.png" -nt "/tmp/cu/$name/closeup.kicad_pcb" ]; then shot "$name-final"; else shot "$name"; fi
  save "$name"
  pkill -9 pcbnew; sleep 2
}
# 對話框內的點（相對於對話框左上角，與 `menus.py tree` 的 @x,y 相同）
# （對話框的位置取 dlg 讀出的樹第一行「# frame '…' WxH @x,y」）
dlgpos() { o=$(head -1 "$DLGTXT" | sed 's/.*@\([0-9-]*\),\([0-9-]*\).*/\1 \2/'); set -- $1 $2 $o; echo $(($3 + $1)) $(($4 + $2)); }
dlgclick() { set -- $(dlgpos "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1.5; }
# Properties 面板（左側）截圖
panel() { import -window root -crop 300x720+0+120 "/out/$P-$1.png"; }
