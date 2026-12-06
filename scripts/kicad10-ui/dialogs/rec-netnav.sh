#!/bin/sh
# KiCad 10.0.8 的 Net Navigator 面板：View → Panels → Net Navigator。輸出 /out/nn-*.{png,txt}
# 執行：docker run ... -v "$PWD/scripts/kicad10-ui:/rec:ro" -v "$PWD/scripts/kicad10-ui/dialogs:/t:ro" -v /tmp/kdlg:/out --entrypoint sh webos-kicad-ui:10.0.8 /t/rec-netnav.sh
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets
import -window root /out/nn-0-open.png
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
import -window root /out/nn-1-panel.png
$M tree "nets — Schematic Editor" /out/nn-1-panel.txt >/dev/null 2>&1
echo done
