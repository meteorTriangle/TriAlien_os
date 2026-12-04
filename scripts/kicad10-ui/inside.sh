#!/bin/sh
# 在輔助映像內執行（由 record.sh 呼叫）。$1＝輸出目錄。
set -eu
OUT=$1
HERE=$(dirname "$0")
M="python3 $HERE/menus.py"
export HOME=/tmp/khome DISPLAY=:99 GTK_MODULES=gail:atk-bridge NO_AT_BRIDGE=0
mkdir -p "$HOME"
Xvfb :99 -screen 0 1600x1000x24 >/dev/null 2>&1 &
sleep 1
eval "$(dbus-launch --sh-syntax)"
/usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 &
sleep 2
openbox >/dev/null 2>&1 &
sleep 1

# 第一次啟動的設定精靈：以預設選項按完「Next／Finish」（按鈕沒有出現在 AT-SPI，焦點在連結上所以 Enter 無效，只能點擊按鈕位置）
setup_wizard() {
  for _ in $(seq 8); do
    w=$(xdotool search --name "KiCad Setup" 2>/dev/null | head -1) || true
    [ -z "$w" ] && return 0
    eval "$(xdotool getwindowgeometry --shell "$w")"
    xdotool mousemove $((X + 529)) $((Y + 423)) click 1
    sleep 2
  done
}

# 啟動程式並等主視窗出現；$1＝程式，$2＝主視窗標題子字串
launch() {
  "$1" >/dev/null 2>&1 &
  PID=$!
  for _ in $(seq 60); do
    setup_wizard
    if $M list 2>/dev/null | grep -q -- "$2"; then
      sleep 3
      setup_wizard
      return 0
    fi
    sleep 1
  done
  echo "無法啟動 $1" >&2; return 1
}

# 觸發主視窗的選單項目並記錄新開的視窗；$1＝主視窗標題，$2＝選單路徑，$3＝新視窗標題，$4＝輸出檔
sub() {
  if $M open "$1" "$2" && sleep 6 && $M dump "$3" "$OUT/$4"; then :; else echo "略過：$2" >&2; fi
}

stop() { kill "$PID" 2>/dev/null || true; sleep 2; pkill -f "$1" 2>/dev/null || true; sleep 1; }

launch kicad "KiCad 10"
$M dump "KiCad 10" "$OUT/project-manager.md"
stop kicad

launch eeschema "Schematic Editor"
$M dump "Schematic Editor" "$OUT/schematic-editor.md"
sub "Schematic Editor" "Tools/Symbol Editor" "Symbol Editor" symbol-editor.md
sub "Schematic Editor" "Inspect/Simulator" "SPICE Simulator" simulator.md
sub "Schematic Editor" "View/Symbol Library Browser" "Symbol Library Browser" symbol-library-browser.md
stop eeschema

# 原理圖編輯器的右鍵（情境）選單：每種物件各開一個只含該物件的小原理圖，Zoom to Objects 後對畫布中心按右鍵
rm -rf /tmp/ctxdemo && python3 "$HERE/ctxdemo.py" /tmp/ctxdemo
# $1＝示範檔，$2＝輸出檔，$3＝按右鍵的位置（center＝物件上；corner＝空白處）
ctx() {
  eeschema "/tmp/ctxdemo/$1/$1.kicad_sch" >/dev/null 2>&1 &
  PID=$!
  t="$1 — Schematic Editor"
  for _ in $(seq 60); do $M list 2>/dev/null | grep -q -- "$t" && break; sleep 1; done
  sleep 4
  if ! c=$($M canvas "$t"); then echo "略過：$2 的右鍵選單（沒有開啟 $1）" >&2; stop eeschema; return 0; fi
  set -- "$1" "$2" "$3" $c
  w=$(xdotool search --name "$t" | head -1)
  xdotool windowactivate --sync "$w"
  # 點空白處讓畫布取得焦點（不會選到東西），再 Zoom to Objects
  xdotool mousemove $(($4 + 20)) $(($5 + 20)) click 1
  sleep 0.5
  xdotool key Escape ctrl+Home
  sleep 2
  if [ "$3" = center ]; then xdotool mousemove $(($4 + $6 / 2)) $(($5 + $7 / 2)); else xdotool mousemove $(($4 + 20)) $(($5 + 20)); fi
  sleep 0.5
  xdotool click 3
  sleep 2
  $M popup "Schematic Editor — context menu: $2" "$OUT/schematic-context-$2.md" || echo "略過：$2 的右鍵選單" >&2
  xdotool key Escape
  stop eeschema
}
ctx symbol symbol center
ctx unit multi-unit-symbol center
ctx power power-symbol center
ctx wire wire center
ctx bus bus center
ctx junction junction center
ctx noconnect no-connect center
ctx label label center
ctx glabel global-label center
ctx hlabel hierarchical-label center
ctx directive directive-label center
ctx text text center
ctx sheet sheet center
ctx empty none corner

launch pcbnew "PCB Editor"
$M dump "PCB Editor" "$OUT/pcb-editor.md"
sub "PCB Editor" "Tools/Footprint Editor" "Footprint Editor" footprint-editor.md
sub "PCB Editor" "View/3D Viewer" "3D Viewer" 3d-viewer.md
sub "PCB Editor" "View/Footprint Library Browser" "Footprint Library Browser" footprint-library-browser.md
stop pcbnew

for p in "gerbview|Gerber Viewer|gerber-viewer.md" "pl_editor|Drawing Sheet Editor|drawing-sheet-editor.md" "bitmap2component|Image Converter|image-converter.md" "pcb_calculator|Calculator|pcb-calculator.md"; do
  bin=${p%%|*}; rest=${p#*|}; title=${rest%%|*}; file=${rest#*|}
  if launch "$bin" "$title"; then $M dump "$title" "$OUT/$file" || echo "略過：$bin 沒有選單列" >&2; fi
  stop "$bin"
done
