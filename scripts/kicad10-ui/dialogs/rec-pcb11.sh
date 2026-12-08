#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的表格與條碼（15-D2）：Draw Tables 兩點拉出的大小規則、儲存格文字的存檔格式、
# 點表格框線選到什麼、表格與條碼的旋轉／翻面、非正方形條碼與 Code 128 的編輯點與存檔。
# 執行方式：sh runrec.sh rec-pcb11.sh ["名稱 …"]
P=pcb11
. /t/pcbdraw-lib.sh

# ── 表格：拉出的大小（rec-pcb9 的 91,91→96,93.5 存成 5 × 3）──
run table-big 'layer $L_FSILK; tb $RT_TABLE; click 91 91; move 97.3 93.2; shot table-big-prev; click 97.3 93.2; dlg table-big-new && press "$T" OK; key Escape; key Escape'
run table-small 'layer $L_FSILK; tb $RT_TABLE; click 91 91; click 92 91.5; dlg table-small-new && press "$T" OK; key Escape; key Escape'
run table-tall 'layer $L_FSILK; tb $RT_TABLE; click 91 91; click 93 94; dlg table-tall-new && press "$T" OK; key Escape; key Escape'
run table-up 'layer $L_FSILK; tb $RT_TABLE; click 96 93.5; click 91 91; dlg table-up-new && press "$T" OK; key Escape; key Escape'
# 儲存格文字：選儲存格按 E，在 Cell contents 打字
run table-text 'layer $L_FSILK; tb $RT_TABLE; click 91 91; click 96 93.5; dlg table-text-new && press "$T" OK; key Escape; key Escape; click 93 92; key e; dlg table-text-dlg && { dlgclick 197 199; xdotool type --delay 80 T1; sleep 1; shot table-text-typed; press "$T" OK; }; key Escape; shot table-text-after'
# 點框線、旋轉、翻面
run table-edge 'layer $L_FSILK; tb $RT_TABLE; click 91 91; click 96 93.5; dlg table-edge-new && press "$T" OK; key Escape; key Escape; click 91 92; panel pn-table-edge; shot table-edge-sel'
run table-rot 'layer $L_FSILK; tb $RT_TABLE; click 91 91; click 96 93.5; dlg table-rot-new && press "$T" OK; key Escape; key Escape; click 93 92; key r; shot table-rot-after'
run table-flip 'layer $L_FSILK; tb $RT_TABLE; click 91 91; click 96 93.5; dlg table-flip-new && press "$T" OK; key Escape; key Escape; click 93 92; key f; shot table-flip-after'

# ── 條碼：非正方形（Size 10 × 6）、Code 128、旋轉、翻面 ──
bcsize() { dlgclick 150 239; key ctrl+a; xdotool type --delay 80 "$1"; dlgclick 150 276; key ctrl+a; xdotool type --delay 80 "$2"; sleep 1; }
run bc-rect 'layer $L_FSILK; menu "Place/Add Barcode"; click 93 92; dlg bc-rect-new && { xdotool type --delay 80 AB12; bcsize 10 6; shot bc-rect-typed; press "$T" OK; }; key Escape; key Escape; click 93 92; shot bc-rect-sel; panel pn-bc-rect'
run bc-128 'layer $L_FSILK; menu "Place/Add Barcode"; click 93 92; dlg bc-128-new && { xdotool type --delay 80 AB12; press "$T" "Code 128 (ISO 15417)"; bcsize 10 4; press "$T" OK; }; key Escape; key Escape; click 93 92; shot bc-128-sel; panel pn-bc-128'
run bc-rot 'layer $L_FSILK; menu "Place/Add Barcode"; click 93 92; dlg bc-rot-new && { xdotool type --delay 80 AB12; bcsize 10 6; press "$T" OK; }; key Escape; key Escape; click 93 92; key r; shot bc-rot-after'
run bc-flip 'layer $L_FSILK; menu "Place/Add Barcode"; click 93 92; dlg bc-flip-new && { xdotool type --delay 80 AB12; bcsize 10 6; press "$T" OK; }; key Escape; key Escape; click 93 92; key f; shot bc-flip-after'
run bc-props 'layer $L_FSILK; menu "Place/Add Barcode"; click 93 92; dlg bc-props-new && { xdotool type --delay 80 AB12; bcsize 10 6; press "$T" OK; }; key Escape; key Escape; props 93 92 bc-props-dlg'

pkill -9 pcbnew; sleep 2
ls -la /out/pcb11-* >&2
