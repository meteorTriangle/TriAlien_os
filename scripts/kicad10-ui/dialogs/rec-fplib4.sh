#!/bin/sh
# KiCad 10.0.8 封裝編輯器的函式庫操作（D14-8，14-C）：唯讀官方庫、Revert／Close／未儲存提示、
# 右鍵選單的 Rename／Delete／Duplicate／Copy-Paste、Import／Export。每個實驗用全新的編輯器。
# 執行方式見 rec-fplib.sh（腳本換成 /t/rec-fplib4.sh）。
. /t/fplib-lib.sh
fresh() { pkill -f pcbnew >/dev/null 2>&1; sleep 3; open_fpedit; }
click() { xdotool mousemove "$1" "$2" click 1; sleep "${3:-1.5}"; }
inplace() { echo "--- $1" >&2; ls -la /tmp/fl/demo.pretty /tmp/fl/MyLib.pretty >&2 2>/dev/null; }
load_c() { xdotool mousemove 80 198 click --repeat 2 --delay 120 1; sleep 4; }
dirty() { xdotool mousemove 890 300 click 1; sleep 0.5; xdotool key ctrl+a; sleep 0.5; xdotool key r; sleep 1; }

# 7. 官方（唯讀）庫的封裝：標題、存檔
fresh
click 110 117 0.5; xdotool key ctrl+a; xdotool type --delay 60 "Resistor_SMD"; sleep 2
xdotool key Down; sleep 0.5; xdotool key Right; sleep 1; shot s7-filter
xdotool mousemove 80 198 click --repeat 2 --delay 120 1; sleep 4
shot s7-loaded
$M list >&2
xdotool key ctrl+s; fp_dialog s7-save
esc
dirty
$M list >&2
xdotool key ctrl+s; fp_dialog s7-save-dirty

# 8. Revert、Close、未儲存提示
fresh; filter_demo; load_c; dirty; shot s8-dirty
fm "File/Revert"; fp_dialog s8-revert; esc; shot s8-after-revert-esc; $M list >&2
fm "File/Close"; fp_dialog s8-close; esc; shot s8-after-close-esc; $M list >&2
# 髒的時候開別的封裝：提示後選 Discard Changes
xdotool mousemove 80 223 click --repeat 2 --delay 120 1; fp_dialog s8-switch
click 536 537 4; shot s8-switched; $M list >&2

# 9a. Rename
fresh; filter_demo
xdotool mousemove 80 223 click 3; sleep 1.5
pd "Rename Footprint"; fp_dialog s9-rename
xdotool key ctrl+a; xdotool type --delay 40 "R_RENAMED"; sleep 0.5; xdotool key Return; sleep 3
shot s9-renamed; $M list >&2; inplace rename
cp /tmp/fl/demo.pretty/R_RENAMED.kicad_mod /out/fplib-renamed.txt 2>/dev/null

# 9b. Delete
fresh; filter_demo
xdotool mousemove 80 223 click 3; sleep 1.5
pd "Delete Footprint from Library"; fp_dialog s9-delete
xdotool key Return; sleep 3; shot s9-deleted; inplace delete

# 9c. Duplicate
fresh; filter_demo
xdotool mousemove 80 223 click 3; sleep 1.5
pd "Duplicate Footprint"; sleep 3; shot s9-duplicated; $M list >&2; inplace duplicate
fp_dialog s9-dup-dialog

# 9d. New Library MyLib，Copy → Paste；Cut → Paste
fresh
fm "File/New Library"; fp_dialog s9-newlib
xdotool key ctrl+a; xdotool type --delay 40 "MyLib.pretty"; sleep 0.5; xdotool key Return; sleep 3
filter_demo
xdotool mousemove 80 223 click 3; sleep 1.5
pd "Copy Footprint"; sleep 1
click 110 117 0.5; xdotool key ctrl+a; xdotool type --delay 60 "MyLib"; sleep 2; shot s9-mylib
xdotool mousemove 60 173 click 3; sleep 1.5
$M popup "Footprint Editor" /out/fplib-tree-library-paste.md 'MyLib 庫列右鍵選單（剪貼簿有封裝時）。' >&2
pd "Paste Footprint"; sleep 3; shot s9-pasted; $M list >&2; inplace paste
cp /tmp/fl/MyLib.pretty/*.kicad_mod /out/fplib-pasted.txt 2>/dev/null

# 9e. Export Footprint（目前的封裝）與 Import Footprint
fresh; filter_demo; load_c
fm "File/Export/Footprint"; fp_dialog s9-export
xdotool key ctrl+a; xdotool type --delay 40 "/out/exported.kicad_mod"; sleep 0.5; xdotool key Return; sleep 3
ls -la /out/exported.kicad_mod >&2
fm "File/Import/Footprint"; fp_dialog s9-import
xdotool key ctrl+l; xdotool type --delay 30 "/corpus/footprints/Resistor_SMD.pretty/R_1206_3216Metric.kicad_mod"; sleep 0.5; xdotool key Return; sleep 4
shot s9-imported; $M list >&2
xdotool key ctrl+s; fp_dialog s9-import-save
