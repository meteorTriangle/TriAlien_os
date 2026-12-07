#!/bin/sh
# KiCad 10.0.8 封裝編輯器：庫列右鍵 New Footprint 的行內命名（Enter／Esc）、Save As 時 Value 與名稱不同的封裝（D14-8，14-C）。
# 執行方式見 rec-fplib.sh（腳本換成 /t/rec-fplib6.sh，並加 -e VTEST=1）。
VTEST=1
export VTEST
. /t/fplib-lib.sh
fresh() { pkill -f pcbnew >/dev/null 2>&1; sleep 3; open_fpedit; }
click() { xdotool mousemove "$1" "$2" click 1; sleep "${3:-1.5}"; }
inplace() { echo "--- $1" >&2; ls -la /tmp/fl/demo.pretty >&2; }

# 14. Save As：Value（SOMETHING）與名稱（V_TEST）不同的封裝，另存為 V_NEW 後 Value 是否改變
fresh; filter_demo
xdotool mousemove 80 273 click --repeat 2 --delay 120 1; sleep 4; shot s14-loaded; $M list >&2
fm "File/Save As"; fp_dialog s14-saveas
click 725 313 0.5; xdotool key ctrl+a; xdotool type --delay 40 "V_NEW"; sleep 0.5
click 500 374 0.8; click 952 630 3
inplace s14
cp /tmp/fl/demo.pretty/V_NEW.kicad_mod /out/fplib-v-new.txt 2>/dev/null
grep -n '"Value"' /tmp/fl/demo.pretty/V_NEW.kicad_mod >&2
shot s14-after; $M list >&2

# 15. 庫列右鍵 New Footprint 後在行內編輯框輸入名稱、Enter
fresh; filter_demo
xdotool mousemove 60 173 click 3; sleep 1.5
pd "New Footprint"; sleep 3; shot s15-new; $M list >&2
inplace s15-new
xdotool key ctrl+a; xdotool type --delay 40 "N15"; sleep 0.5; shot s15-typed
xdotool key Return; sleep 3; shot s15-entered; $M list >&2
inplace s15-entered
cp /tmp/fl/demo.pretty/N15.kicad_mod /out/fplib-n15.txt 2>/dev/null
xdotool mousemove 890 300 click 1; sleep 0.5
xdotool key ctrl+s; fp_dialog s15-save; shot s15-saved; $M list >&2
inplace s15-saved
cp /tmp/fl/demo.pretty/N15.kicad_mod /out/fplib-n15-saved.txt 2>/dev/null
esc

# 16. 同上，但在行內編輯框按 Escape
fresh; filter_demo
xdotool mousemove 60 173 click 3; sleep 1.5
pd "New Footprint"; sleep 3
xdotool key Escape; sleep 2; shot s16-esc; $M list >&2
inplace s16-esc
xdotool mousemove 890 300 click 1; sleep 0.5
xdotool key ctrl+s; fp_dialog s16-save; shot s16-saved; $M list >&2
inplace s16-saved
esc
