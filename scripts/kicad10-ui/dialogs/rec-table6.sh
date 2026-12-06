#!/bin/sh
# KiCad 10.0.8 原理圖表格編輯（D12A-68）第六階段：合併區域（r1c1～r2c2）旁後再增刪列／欄、對合併格本身增刪。
# 每個情境重新開啟 KiCad：先拖曳選 r1c1～r2c2 並 Merge Cells，再點目標格後選單。結果 /out/tbl6-<名稱>.kicad_sch。
. /t/common.sh
T="tbl — Schematic Editor"
drag() { xdotool mousemove 560 316; xdotool mousedown 1; sleep 0.3; xdotool mousemove 600 325; sleep 0.3; xdotool mousemove 660 336; sleep 0.3; xdotool mouseup 1; sleep 1; }
op() {
  name=$1; x=$2; y=$3; item=$4
  mk tbl "$(python3 /t/tablegen.py 3 3)"
  open_sch tbl
  xdotool key Home; sleep 1.5
  drag; xdotool mousemove 584 318 click 3; sleep 1; $M popupdo "Merge Cells"; sleep 1.5
  xdotool mousemove 900 600 click 1; sleep 0.5
  xdotool mousemove $x $y click 1; sleep 0.8
  xdotool mousemove $x $y click 3; sleep 1
  $M popupdo "$item" || echo "$name: 找不到 $item" >&2
  sleep 1.5
  import -window root "/out/tbl6-$name.png"
  xdotool key ctrl+s; sleep 3
  cp /tmp/ctxdemo/tbl/tbl.kicad_sch "/out/tbl6-$name.kicad_sch"
  close_all
}
op addRowBelowSide 728 318 "Add Row Below"
op addRowAboveSide 728 334 "Add Row Above"
op delRowSide 728 318 "Delete Row(s)"
op delRowSide2 728 334 "Delete Row(s)"
op addColBeforeSide 656 350 "Add Column Before"
op delColSide 584 350 "Delete Column(s)"
op delColSide2 656 350 "Delete Column(s)"
op addRowBelowMerged 620 326 "Add Row Below"
op addRowAboveMerged 620 326 "Add Row Above"
op addColAfterMerged 620 326 "Add Column After"
op delRowMerged 620 326 "Delete Row(s)"
op delColMerged 620 326 "Delete Column(s)"
