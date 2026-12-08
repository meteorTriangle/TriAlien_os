#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的表格與條碼補充（15-D2）：Draw Tables 拉出比 3 mm 高、比 5 mm 窄／寬很多時的大小
# （rec-pcb11 的四個樣本高度都是 3），以及旋轉 90° 的條碼再翻面後存的角度。
# 執行方式：sh runrec.sh rec-pcb12.sh ["名稱 …"]
P=pcb12
. /t/pcbdraw-lib.sh

run table-dy5 'layer $L_FSILK; tb $RT_TABLE; click 91 91; click 93 96; dlg table-dy5-new && press "$T" OK; key Escape; key Escape'
run table-wide 'layer $L_FSILK; tb $RT_TABLE; click 91 91; click 103 97; dlg table-wide-new && press "$T" OK; key Escape; key Escape'

bcsize() { dlgclick 150 239; key ctrl+a; xdotool type --delay 80 "$1"; dlgclick 150 276; key ctrl+a; xdotool type --delay 80 "$2"; sleep 1; }
run bc-rotflip 'layer $L_FSILK; menu "Place/Add Barcode"; click 93 92; dlg bc-rotflip-new && { xdotool type --delay 80 AB12; bcsize 10 6; press "$T" OK; }; key Escape; key Escape; click 93 92; key r; key f; shot bc-rotflip-after'

pkill -9 pcbnew; sleep 2
ls -la /out/pcb12-* >&2
