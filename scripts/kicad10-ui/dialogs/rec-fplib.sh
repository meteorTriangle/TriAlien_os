#!/bin/sh
# KiCad 10.0.8 封裝編輯器的函式庫工作流（D14-8，14-C）：獨立開啟的封裝編輯器（由 PCB 編輯器的 Tools › Footprint Editor 開啟），
# 讀函式庫樹、右鍵選單、File 選單的啟用狀態、各對話框，並把操作後存下的 .kicad_mod 寫到 /out/fplib-<實驗>/。
# 執行方式（要另外掛官方函式庫樣本 /corpus）：
#   mkdir -p /tmp/kdlg && docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
#     -v "$PWD/scripts/kicad10-ui:/rec:ro" -v "$PWD/scripts/kicad10-ui/dialogs:/t:ro" -v /tmp/kdlg:/out -v "$HOME/kicad-corpus:/corpus:ro" \
#     --entrypoint sh webos-kicad-ui:10.0.8 /t/rec-fplib.sh
. /t/fplib-lib.sh
open_fpedit
$M list >&2
shot start
