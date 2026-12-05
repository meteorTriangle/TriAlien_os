#!/bin/sh
# KiCad 10.0.8 對話框的行為（D12A-41）：數值欄位算式與單位、無效值按 OK、多選不同值、對話框內復原、單獨選取接點。
# 結果整理在 web/packages/kicad-ui/kicad10/dialogs/behavior.md；算式表也在 kicad-ui/dialog.test.ts。執行方式見 rec-sch.sh。
. /t/common.sh
mk wires2 "$(W 80.01 100.33 120.65 100.33 a0000000-0000-0000-0000-000000000011)
(wire (pts (xy 80.01 110.49) (xy 120.65 110.49)) (stroke (width 0.254) (type dash)) (uuid \"a0000000-0000-0000-0000-000000000012\"))"
fields() { $M tree "$1" 2>/dev/null | grep -E "^ *text " | grep -v hidden | sed 's/ @.*//' | tr '\n' ' '; echo; }
# 1. 算式
open_sch wire; select_all; xdotool key e; sleep 3
for e in '1.27mm*2' '10+5' '2^3' '(1+2)*3' '1in' '25.4mm' '100mil+1mm' '3/2' '-5' 'abc' '1,5' '5 mils' '10th' '2"' '1e2' 'sqrt(4)' '50%' '1+'; do
  xdotool key ctrl+a; xdotool type --delay 30 "$e"; xdotool key Tab; sleep 0.7
  echo "EXPR [$e] -> $(fields 'Wire & Bus Properties')"
  xdotool key shift+Tab; sleep 0.3
done
import -window root /out/b-expr.png
# 2. 無效值按 OK
xdotool key ctrl+a; xdotool type --delay 30 'abc'; xdotool key Return; sleep 2
$M list
import -window root /out/b-invalid.png
$M tree "Wire & Bus Properties" /out/b-invalid.txt >/dev/null 2>&1
xdotool key Escape; sleep 1; xdotool key Escape; sleep 1
close_all
# 3. 多選不同值
open_sch wires2; select_all; xdotool key e; sleep 3
echo "MULTI -> $(fields 'Wire & Bus Properties')"
$M tree "Wire & Bus Properties" /out/wires-multi.txt >/dev/null 2>&1
import -window root /out/wires-multi.png
close_all
# 4. 對話框內復原
open_sch label; select_all; xdotool key e; sleep 3
echo "U0 -> $(fields 'Label Properties')"
xdotool key ctrl+a; xdotool type --delay 30 'NEWNAME'; sleep 0.5
xdotool key Tab; sleep 0.5
echo "U1 typed -> $(fields 'Label Properties')"
# 文字大小欄位
eval "$($M tree 'Label Properties' | grep "text text='100'" | sed -n "s/.*@\([0-9]*\),\([0-9]*\) .*/TX=\1 TY=\2/p")"
D=$(xdotool search --name 'Label Properties' | head -1); eval "$(xdotool getwindowgeometry --shell "$D")"
xdotool mousemove $((X + TX + 20)) $((Y + TY + 10)) click 1; sleep 0.3
xdotool key ctrl+a; xdotool type --delay 30 '200'; xdotool key Tab; sleep 0.5
echo "U2 size -> $(fields 'Label Properties')"
xdotool key ctrl+z; sleep 0.8
echo "U3 ctrl+z -> $(fields 'Label Properties')"
xdotool key ctrl+z; sleep 0.8
echo "U4 ctrl+z -> $(fields 'Label Properties')"
xdotool key ctrl+z; sleep 0.8
echo "U5 ctrl+z -> $(fields 'Label Properties')"
xdotool key ctrl+y; sleep 0.8
echo "U6 ctrl+y -> $(fields 'Label Properties')"
xdotool key ctrl+shift+z; sleep 0.8
echo "U7 ctrl+shift+z -> $(fields 'Label Properties')"
import -window root /out/b-undo.png
close_all
# 5. 單獨的接點
open_sch junc
eval "$($M canvas 'junc — Schematic Editor' | awk '{printf "CX=%d CY=%d", $1+$3/2, $2+$4/2}')"
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape ctrl+Home; sleep 1
xdotool mousemove $CX $CY click 1; sleep 1; xdotool key e; sleep 2
grab_dialog junction-only
close_all
