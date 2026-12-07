#!/bin/sh
# KiCad 10.0.8 封裝編輯器：Import Footprint、Save As 的 Value 與名稱字元、Pin Library、庫右鍵 New Footprint（D14-8，14-C）。
# 執行方式見 rec-fplib.sh（腳本換成 /t/rec-fplib5.sh，並加 -e VTEST=1）。
VTEST=1
export VTEST
. /t/fplib-lib.sh
fresh() { pkill -f pcbnew >/dev/null 2>&1; sleep 3; open_fpedit; }
click() { xdotool mousemove "$1" "$2" click 1; sleep "${3:-1.5}"; }
inplace() { echo "--- $1" >&2; ls -la /tmp/fl/demo.pretty >&2; }

# 10. Import Footprint：檔案對話框選檔後
fresh
fm "File/Import/Footprint"; fp_dialog s10-import
xdotool key ctrl+l; sleep 0.5; xdotool type --delay 30 "/corpus/footprints/Resistor_SMD.pretty/R_1206_3216Metric.kicad_mod"; sleep 0.5; xdotool key Return; sleep 4
shot s10-imported; $M list >&2
$M dump "Footprint Editor" /out/fplib-menu-imported.md >/dev/null 2>&1
xdotool key ctrl+s; fp_dialog s10-import-save; shot s10-import-save2
esc

# 11. Save As：Value 與名稱不同的封裝、名稱欄的非法字元、預選的庫
fresh; filter_demo
xdotool mousemove 80 273 click --repeat 2 --delay 120 1; sleep 4; shot s11-loaded; $M list >&2
fm "File/Save As"; fp_dialog s11-saveas
xdotool key ctrl+a; xdotool type --delay 40 'p\q"r<s>t|u v'; sleep 0.5
$M tree "Save Footprint As" /out/fplib-s11-typed.txt >/dev/null 2>&1
shot s11-typed
click 700 586 0.5; xdotool type --delay 40 demo; sleep 1.5; shot s11-filtered
xdotool key ctrl+a; xdotool key BackSpace
click 725 313 0.5; xdotool key ctrl+a; xdotool type --delay 40 "V_NEW"; sleep 0.5
click 500 374 0.8; click 952 630 3
inplace s11
cp /tmp/fl/demo.pretty/V_NEW.kicad_mod /out/fplib-v-new.txt 2>/dev/null
grep -n '"Value"' /tmp/fl/demo.pretty/V_NEW.kicad_mod >&2

# 12. Pin Library（右鍵庫列）：釘選後的順序與選單
fresh; filter_demo
xdotool mousemove 60 173 click 3; sleep 1.5
pd "Pin Library"; sleep 2
xdotool mousemove 238 117 click 1; sleep 1; xdotool key Escape; sleep 0.5
click 110 117 0.5; xdotool key ctrl+a; xdotool key BackSpace; sleep 2; shot s12-pinned
xdotool mousemove 60 173 click 3; sleep 1.5
$M popup "Footprint Editor" /out/fplib-tree-library-pinned.md '庫已釘選時庫列的右鍵選單。' >&2
xdotool key Escape; sleep 0.5

# 13. 庫列右鍵 New Footprint，再 Save：預選的庫
fresh; filter_demo
xdotool mousemove 60 173 click 3; sleep 1.5
pd "New Footprint"; sleep 3; shot s13-new; $M list >&2
xdotool mousemove 890 300 click 1; sleep 0.5
xdotool key ctrl+s; fp_dialog s13-saveas
click 700 586 0.5; xdotool type --delay 40 demo; sleep 1.5; shot s13-filtered
