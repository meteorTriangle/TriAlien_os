# 封裝編輯器函式庫工作流實驗的共用函式（rec-fplib*.sh 用 `. /t/fplib-lib.sh` 載入，D14-8）。
. /t/common.sh
HEAD='(kicad_pcb (version 20260206) (generator "pcbnew") (generator_version "10.0") (general (thickness 1.6) (legacy_teardrops no)) (paper "A4") (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (9 "F.Adhes" user "F.Adhesive") (11 "B.Adhes" user "B.Adhesive") (13 "F.Paste" user) (15 "B.Paste" user) (5 "F.SilkS" user "F.Silkscreen") (7 "B.SilkS" user "B.Silkscreen") (1 "F.Mask" user) (3 "B.Mask" user) (17 "Dwgs.User" user "User.Drawings") (19 "Cmts.User" user "User.Comments") (21 "Eco1.User" user "User.Eco1") (23 "Eco2.User" user "User.Eco2") (25 "Edge.Cuts" user) (27 "Margin" user) (31 "F.CrtYd" user "F.Courtyard") (29 "B.CrtYd" user "B.Courtyard") (35 "F.Fab" user) (33 "B.Fab" user)))'
# 專案：fp-lib-table 有一個專案函式庫 demo（三個官方封裝的複本）
mkproj() {
  rm -rf /tmp/fl && mkdir -p /tmp/fl/demo.pretty
  for n in R_0603_1608Metric R_0805_2012Metric; do cp "/corpus/footprints/Resistor_SMD.pretty/$n.kicad_mod" /tmp/fl/demo.pretty/; done
  cp /corpus/footprints/Capacitor_SMD.pretty/C_0603_1608Metric.kicad_mod /tmp/fl/demo.pretty/
  # Value 與名稱不同的封裝（Save As／Rename 時 Value 是否跟著變）：只有 rec-fplib5 需要，列在樹的第四個
  if [ -n "${VTEST:-}" ]; then sed 's/(property "Value" "R_0805_2012Metric"/(property "Value" "SOMETHING"/' /corpus/footprints/Resistor_SMD.pretty/R_0805_2012Metric.kicad_mod > /tmp/fl/demo.pretty/V_TEST.kicad_mod; fi
  printf '(fp_lib_table\n  (version 7)\n  (lib (name "demo")(type "KiCad")(uri "${KIPRJMOD}/demo.pretty")(options "")(descr "Demo"))\n)\n' > /tmp/fl/fp-lib-table
  echo "$HEAD" > /tmp/fl/fl.kicad_pcb
  echo '{}' > /tmp/fl/fl.kicad_pro
}
shot() { import -window root "/out/fplib-$1.png"; }
# 開啟獨立的封裝編輯器
open_fpedit() {
  mkproj
  pcbnew /tmp/fl/fl.kicad_pcb >/dev/null 2>&1 &
  for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 5; setup_wizard; sleep 1
  pw=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$pw" 0 0 windowsize "$pw" 1400 900; sleep 2
  xdotool windowactivate --sync "$pw"; sleep 1
  $M dump " — PCB Editor" /out/fplib-pcb-menu.md >/dev/null 2>&1
  $M open " — PCB Editor" "Tools/Footprint Editor" || $M open " — PCB Editor" "Tools/Footprint Editor..."
  for _ in $(seq 60); do $M list 2>/dev/null | grep -q -- "Footprint Editor" && break; sleep 1; done
  sleep 6
  fw=$($M list 2>/dev/null | grep -v "PCB Editor" | grep "Footprint Editor" | head -1)
  echo "footprint editor window: $fw" >&2
  fwid=$(xdotool search --name "Footprint Editor" | tail -1)
  xdotool windowmove "$fwid" 0 0 windowsize "$fwid" 1400 900; sleep 3
  xdotool windowactivate --sync "$fwid"; sleep 2
}
# 等待編輯器本身以外的新視窗（對話框；用目前作用中視窗的標題判斷），讀出控制項並截圖到 /out/fplib-$1.{txt,png}；回傳 1 表示沒有對話框
fp_dialog() {
  T=''
  for _ in $(seq 24); do
    T=$(xdotool getactivewindow getwindowname 2>/dev/null)
    case "$T" in *" — PCB Editor"|*" — Footprint Editor"|"") T='';; *) break;; esac
    sleep 0.5
  done
  sleep 1.2
  if [ -z "$T" ]; then echo "$1: no dialog" >&2; import -window root "/out/fplib-$1.png"; return 1; fi
  echo "$1: $T" >&2
  $M tree "$T" "/out/fplib-$1.txt" >/dev/null 2>&1
  import -window root "/out/fplib-$1.png"
}
# 函式庫樹篩選 demo 並展開：列 demo 在 y=173，三個封裝在 198／223／248
filter_demo() {
  xdotool mousemove 110 117 click 1; sleep 0.5
  xdotool key ctrl+a; xdotool type --delay 60 "demo"; sleep 2
  xdotool key Down; sleep 0.5; xdotool key Right; sleep 1
}
esc() { xdotool key Escape; sleep 0.8; xdotool key Escape; sleep 0.8; }
# 模態對話框會讓 AT-SPI 的 doAction 一直等到對話框關閉，所以放到背景
fm() { $M open "Footprint Editor" "$1" >/dev/null 2>&1 & sleep 1.5; }
pd() { $M popupdo "$1" >/dev/null 2>&1 & sleep 1.5; }
