#!/bin/sh
# behave.sh 的補充：更多算式（含負數、除以 0）、無效值按 OK 兩次、Global Label 跨控制項的復原順序與焦點。執行方式見 rec-sch.sh。
. /t/common.sh
fields() { $M tree "$1" 2>/dev/null | grep -E "^ *(text|check box|combo box) " | grep -v hidden | sed 's/ @.*//;s/^ *//' | tr '\n' '|'; echo; }
# 點對話框中第 N 個符合 $2 的控制項（相對於對話框框架的座標）
clickw() {
  hdr=$($M tree "$1" | head -1); fx=$(echo "$hdr" | sed -n 's/.*@\([0-9]*\),\([0-9]*\)$/\1/p'); fy=$(echo "$hdr" | sed -n 's/.*@\([0-9]*\),\([0-9]*\)$/\2/p')
  pos=$($M tree "$1" | grep -v hidden | grep -F -- "$2" | head -1 | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\) \([0-9]*\)x\([0-9]*\).*/\1 \2 \3 \4/p')
  set -- $pos; xdotool mousemove $((fx + $1 + $3 / 2)) $((fy + $2 + $4 / 2)) click 1; sleep 0.4
}
open_sch wire; select_all; xdotool key e; sleep 3
for e in '1.27mm*2' '10+5' '2^3' '(1+2)*3' '0.5mm' '5mil' '5mils' '5in' '5 mm' ' 7' '1/0' '2*(3+4)' '10-2.5' '+3' '1.5.2'; do
  xdotool key ctrl+a; xdotool type --delay 30 -- "$e"; xdotool key Tab; sleep 0.7
  echo "EXPR [$e] -> $(fields 'Wire & Bus Properties')"
  xdotool key shift+Tab; sleep 0.3
done
xdotool key ctrl+a; xdotool type --delay 30 -- '-5'; xdotool key Tab; sleep 0.7
echo "EXPR [-5] -> $(fields 'Wire & Bus Properties')"
xdotool key shift+Tab; sleep 0.3
xdotool key ctrl+a; xdotool type --delay 30 'abc'; sleep 0.3; xdotool key Return; sleep 2
echo "AFTER OK(abc): $($M list | tr '\n' ' ')"
import -window root /out/b2-invalid.png
for t in $($M list | sed -n 's/^[a-z]* | //p' | grep -v Schematic | tr ' ' '_'); do $M tree "$(echo $t | tr '_' ' ')" /out/b2-invalid-dlg.txt; done
xdotool key Return; sleep 1
echo "AFTER 2nd: $($M list | tr '\n' ' ')"
close_all
# 復原：標籤、文字大小、勾選框、Shape
open_sch glabel; select_all; xdotool key e; sleep 3
T='Global Label Properties'
echo "U0 $(fields "$T")"
xdotool key ctrl+a; xdotool type --delay 30 'AB'; sleep 0.5
clickw "$T" "text text='50'"; xdotool key ctrl+a; xdotool type --delay 30 '75'; xdotool key Tab; sleep 0.5
echo "U1 $(fields "$T")"
clickw "$T" "check box 'Auto'"; echo "U2 check $(fields "$T")"
clickw "$T" "radio button 'Output'"; echo "U3 radio $($M tree "$T" | grep "radio button" | grep checked | sed 's/ @.*//')"
import -window root /out/b2-undo0.png
for i in 1 2 3 4 5 6 7 8; do xdotool key ctrl+z; sleep 0.8; echo "Z$i $(fields "$T") $($M tree "$T" | grep "radio button" | grep checked | sed 's/ @.*//;s/^ *//') focus=$($M tree "$T" | grep focused | sed 's/ @.*//;s/^ *//' | head -1)"; done
for i in 1 2 3; do xdotool key ctrl+y; sleep 0.8; echo "Y$i $(fields "$T") $($M tree "$T" | grep "radio button" | grep checked | sed 's/ @.*//;s/^ *//')"; done
close_all
