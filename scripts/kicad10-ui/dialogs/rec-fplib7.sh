#!/bin/sh
# KiCad 10.0.8 封裝編輯器：樹上選了庫／封裝時的 New Footprint（直接寫進庫）、Save As 的 Value 與沒選庫時按 OK（D14-8，14-C）。
# 執行方式見 rec-fplib.sh（腳本換成 /t/rec-fplib7.sh）。
VTEST=1
export VTEST
. /t/fplib-lib.sh
fresh() { pkill -f pcbnew >/dev/null 2>&1; sleep 3; open_fpedit; }
click() { xdotool mousemove "$1" "$2" click 1; sleep "${3:-1.5}"; }
inplace() { echo "--- $1" >&2; ls -la /tmp/fl/demo.pretty >&2; }

# 17. 左鍵選庫列後 File ▸ New Footprint；再來一次（Untitled 已存在）
fresh; filter_demo
click 60 173 1
fm "File/New Footprint"; sleep 3; shot s17-new; $M list >&2
inplace s17-new
cp /tmp/fl/demo.pretty/Untitled.kicad_mod /out/fplib-untitled-lib.txt 2>/dev/null
xdotool mousemove 60 173 click 3; sleep 1.5
pd "New Footprint"; sleep 3; shot s17-second; $M list >&2
fp_dialog s17-dlg
inplace s17-second
esc

# 18. 左鍵單擊封裝列（只選取、不載入）後 File ▸ New Footprint
fresh; filter_demo
click 80 198 1
fm "File/New Footprint"; sleep 3; shot s18-new; $M list >&2
inplace s18-new

# 19. Save As：Value（SOMETHING）與名稱（V_TEST）不同的封裝；對話框篩選 demo 後選第一列
fresh; filter_demo
xdotool mousemove 80 273 click --repeat 2 --delay 120 1; sleep 4
fm "File/Save As"; fp_dialog s19-saveas
click 700 586 0.5; xdotool type --delay 40 demo; sleep 1.5; shot s19-filtered
$M tree "Save Footprint As" /out/fplib-s19-filtered.txt >/dev/null 2>&1
click 500 374 0.8
click 725 313 0.5; xdotool key ctrl+a; xdotool type --delay 40 "V_NEW"; sleep 0.5; shot s19-ready
click 952 630 3
inplace s19
cp /tmp/fl/demo.pretty/V_NEW.kicad_mod /out/fplib-v-new.txt 2>/dev/null
grep -n '"Value"' /tmp/fl/demo.pretty/V_NEW.kicad_mod >&2
shot s19-after; $M list >&2

# 20. 沒選庫就按 OK
fresh
fm "File/New Footprint"; sleep 3
xdotool key ctrl+s; fp_dialog s20-saveas
xdotool key ctrl+a; xdotool type --delay 40 NOLIB; sleep 0.5
click 952 630 2.5; shot s20-ok; $M list >&2
fp_dialog s20-after
inplace s20
esc
