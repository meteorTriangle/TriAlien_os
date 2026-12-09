#!/bin/sh
# KiCad 10.0.8 Net Inspector（15-G3）：範例板 pic_programmer 打開 View › Panels › Net Inspector，
# 讀出面板的控制項、右鍵選單、設定選單，截圖。
# 執行方式：sh runrec.sh rec-pcb25.sh ["名稱 …"]
P=pcb25
. /t/pcbdraw-lib.sh
openpcb() {
  rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/corpus/demos/$1/." /tmp/b/
  pcbnew "/tmp/b/$2.kicad_pcb" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 8; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  nodialogs open
}
frame() { $M tree " — PCB Editor" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
waitwin() { for _ in $(seq 20); do w=$(xdotool search --name "^$1\$" 2>/dev/null | head -1); [ -n "$w" ] && { echo "$w"; return 0; }; sleep 0.5; done; return 1; }
# 齒輪選單的勾選項設成 on／off（設定會留到下次開 pcbnew，所以先讀狀態）
gearset() {
  xdotool mousemove 1112 663 click 1; sleep 1.5
  $M popup "gear" /tmp/gear.md >/dev/null 2>&1
  line=$(grep -- "- [☐☑] $1\$" /tmp/gear.md | head -1)
  cur=off; echo "$line" | grep -q "☑" && cur=on
  if [ "$cur" = "$2" ]; then xdotool key Escape; sleep 1; return 0; fi
  $M popupdo "$1" >&2 || echo "popupdo 失敗：$1" >&2; sleep 3
}
inspector() { menu "View/Panels/Net Inspector"; sleep 4; }
want() { [ -z "${ONLY:-}" ] || echo " $ONLY " | grep -q " $1 "; }

if want open; then
  openpcb pic_programmer pic_programmer
  frame before
  menu "View/Panels/Net Inspector"
  sleep 3
  frame open
  pkill -9 pcbnew; sleep 2
fi
# 設定（齒輪）選單、列上的右鍵選單、欄位標題的右鍵選單
if want menus; then
  openpcb pic_programmer pic_programmer
  menu "View/Panels/Net Inspector"; sleep 3
  xdotool mousemove 1112 663 click 1; sleep 1.5
  shot gear; $M popup "Net Inspector gear" "/out/$P-gear.md" "pic_programmer：Net Inspector 右上角的設定按鈕" >&2; xdotool key Escape; sleep 1
  xdotool mousemove 430 719 click 1; sleep 1; frame rowsel
  xdotool mousemove 430 719 click 3; sleep 1.5
  shot rowctx; $M popup "Net Inspector row" "/out/$P-rowctx.md" "pic_programmer：Net Inspector 第一列（/CLOCK-RB6）按右鍵" >&2; xdotool key Escape; sleep 1
  xdotool mousemove 600 694 click 3; sleep 1.5
  shot hdrctx; $M popup "Net Inspector header" "/out/$P-hdrctx.md" "pic_programmer：Net Inspector 欄位標題按右鍵" >&2; xdotool key Escape; sleep 1
  xdotool mousemove 600 694 click 1; sleep 1.5; frame sortnc
  pkill -9 pcbnew; sleep 2
fi
# 數值：每塊範例板都顯示全部網路（Show Zero Pad Nets、Show Unconnected Nets）後讀出表格
for b in "pic pic_programmer pic_programmer" "ecc83 ecc83 ecc83-pp" "interf interf_u interf_u" "mw microwave microwave" "multi multichannel multichannel_mixer" "cm5 cm5_minima CM5_MINIMA_3" "stick stickhub StickHub" "rb royalblue54L_feather RoyalBlue54L-Feather" "video video video" "cplx complex_hierarchy complex_hierarchy" "vme vme-wren vme-wren" "tt tiny_tapeout tinytapeout-demo" "cf kit-dev-coldfire-xilinx_5213 kit-dev-coldfire-xilinx_5213"; do
  set -- $b
  want "d-$1" || continue
  openpcb "$2" "$3"; inspector
  frame "def-$1"
  gearset "Show Zero Pad Nets" on; gearset "Show Unconnected Nets" on
  frame "all-$1"
  gearset "Show Zero Pad Nets" off; gearset "Show Unconnected Nets" off
  pkill -9 pcbnew; sleep 2
done
# 報告（Save Net Inspector Report...）與 Time Domain 欄位、Group by Netclass
if want report; then
  openpcb pic_programmer pic_programmer; inspector
  xdotool mousemove 1112 663 click 1; sleep 1.5
  $M popupdo "Save Net Inspector Report..." >&2; sleep 3
  dlg report-dlg
  xdotool key ctrl+a; xdotool type --delay 30 "/out/pcb25-report-pic.csv"; sleep 0.5; xdotool key Return; sleep 3
  shot report-saved; nodialogs report
  gearset "Show Time Domain Details" on; frame timedomain
  gearset "Show Time Domain Details" off
  gearset "Group by Netclass" on; frame groupnc
  gearset "Group by Netclass" off
  pkill -9 pcbnew; sleep 2
fi
echo done
