#!/bin/sh
# KiCad 10.0.8 原理圖選取各種物件時的訊息面板與狀態列（自繪，不在 AT-SPI 中，只截圖）。每種物件一張
# /out/<名稱>.png（只有最下方 110 px）。執行方式同 rec-sch.sh，腳本換成 /t/rec-msgpanel.sh。
. /t/common.sh
shot() { import -window root -crop 1400x110+0+790 +repage "/out/$1.png"; }
for d in symbol unit power wire bus label glabel hlabel directive text sheet entry tbox rect gline junc; do
  open_sch $d
  [ $d = symbol ] && shot none
  select_all
  sleep 1
  shot $d
  close_all
done
cd /out && for d in none symbol unit power wire bus label glabel; do convert $d.png -gravity northwest -pointsize 14 -fill blue -annotate +4+2 $d $d.png; done
convert none.png symbol.png unit.png power.png wire.png bus.png label.png glabel.png -append all1.png
convert hlabel.png directive.png text.png sheet.png entry.png tbox.png rect.png gline.png junc.png -append all2.png
