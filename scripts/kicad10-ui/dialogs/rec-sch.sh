#!/bin/sh
# KiCad 10.0.8 原理圖各種物件的屬性對話框（全選後按 E）：控制項樹寫到 /out/<名稱>.txt、整個畫面截圖 /out/<名稱>.png。
# 控制項樹複製到 web/packages/kicad-ui/kicad10/dialogs/schematic/（D12A-41）。執行（在 repo 根目錄，需要 record.sh 建好的
# webos-kicad-ui:10.0.8 映像）：
#   mkdir -p /tmp/kdlg && docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
#     -v "$PWD/scripts/kicad10-ui:/rec:ro" -v "$PWD/scripts/kicad10-ui/dialogs:/t:ro" -v /tmp/kdlg:/out \
#     --entrypoint sh webos-kicad-ui:10.0.8 /t/rec-sch.sh
# behave.sh、behave2.sh、rec-combos.sh 用同樣的方式執行（輸出在標準輸出）。
. /t/common.sh
for d in symbol unit power wire bus wires label glabel hlabel directive text sheet entry tbox rect gline junc; do
  open_sch $d
  select_all
  xdotool key e; sleep 2
  # junc 全選＝導線＋接點，開的是 Wire & Bus Properties
  n=$d; [ "$d" = junc ] && n=wires-junction
  grab_dialog "$n"
  close_all
done
