#!/bin/sh
# KiCad 10.0.8 原理圖表格編輯（D12A-68）第二階段：從 3×3 表格（格子 r<列>c<欄>）出發，每個操作重新開啟 KiCad，
# 選取（點一格 `one`＝r2c2；拖曳 `drag`＝r1c1～r2c2 四格）、對選取按右鍵執行選單項目、截圖並存檔，
# 結果複製成 /out/tbl-op-<名稱>.kicad_sch、/out/tbl-op-<名稱>.png（與選取後屬性面板／訊息面板的截圖 tbl-sel-<名稱>.png）。
# 格子在畫面上的位置（Home 縮放後）：欄中心 x＝584／656／728，列中心 y＝318／334／350。OPS 環境變數可指定要跑的操作（空白分隔）。
. /t/common.sh
T="tbl — Schematic Editor"
sel_one() { xdotool mousemove 656 334 click 1; sleep 0.8; }
sel_drag() { xdotool mousemove 560 316; xdotool mousedown 1; sleep 0.3; xdotool mousemove 600 325; sleep 0.3; xdotool mousemove 660 336; sleep 0.3; xdotool mouseup 1; sleep 1; }
# 名稱 選取方式 選單項目
op() {
  name=$1; how=$2; item=$3
  mk tbl "$(python3 /t/tablegen.py 3 3)"
  open_sch tbl
  xdotool key Home; sleep 1.5
  sel_$how
  import -window root "/out/tbl-sel-$name.png"
  xdotool mousemove 656 334 click 3; sleep 1
  $M popupdo "$item" || echo "$name: 找不到 $item" >&2
  sleep 1.5
  import -window root "/out/tbl-op-$name.png"
  xdotool key ctrl+s; sleep 3
  cp /tmp/ctxdemo/tbl/tbl.kicad_sch "/out/tbl-op-$name.kicad_sch"
  close_all
}
for o in ${OPS:-addRowAbove addRowBelow addColBefore addColAfter deleteRows deleteCols mergeDrag deleteRowsDrag deleteColsDrag selRow selCol selTable}; do
  case $o in
    addRowAbove) op $o one "Add Row Above" ;;
    addRowBelow) op $o one "Add Row Below" ;;
    addColBefore) op $o one "Add Column Before" ;;
    addColAfter) op $o one "Add Column After" ;;
    deleteRows) op $o one "Delete Row(s)" ;;
    deleteCols) op $o one "Delete Column(s)" ;;
    mergeDrag) op $o drag "Merge Cells" ;;
    deleteRowsDrag) op $o drag "Delete Row(s)" ;;
    deleteColsDrag) op $o drag "Delete Column(s)" ;;
    selRow) op $o one "Select Row(s)" ;;
    selCol) op $o one "Select Column(s)" ;;
    selTable) op $o one "Select Table" ;;
  esac
done
