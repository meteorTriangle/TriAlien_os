#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的繪圖工具（15-D）：在 closeup 板的空白處畫各種物件，存檔看格式與預設值，
# 再點選物件按 E 讀出屬性對話框（pcb9-<名稱>-dlg.txt／.png）。每個實驗重新開 pcbnew（pcbdraw-lib.sh）。
# 作用層開檔時是 F.Cu。工具從右側工具列啟動（第一次點擊才是起點）；標註、點、條碼從 Place 選單啟動。
# 執行方式：sh runrec.sh rec-pcb9.sh ["名稱 …"]
. /t/pcbdraw-lib.sh

# ── 圖形 ──
run ln-cu 'tb $RT_LINE; click 91 91; click 96 91; key Escape; key Escape; props 93.5 91 ln-cu-dlg'
run ln-silk 'layer $L_FSILK; tb $RT_LINE; click 91 91; click 96 91; key Escape; key Escape; props 93.5 91 ln-silk-dlg'
run ln-edge 'layer $L_EDGE; tb $RT_LINE; click 91 91; click 96 91; key Escape; key Escape'
run ln-dwgs 'layer $L_DWGS; tb $RT_LINE; click 91 91; click 96 93; key Escape; key Escape'
run ln-chain 'layer $L_FSILK; tb $RT_LINE; click 91 91; click 96 91; click 96 93.5; key Escape; key Escape'
run arc 'layer $L_FSILK; tb $RT_ARC; click 93 92.5; click 95 92.5; move 93 90.5; shot arc-prev; click 93 90.5; key Escape; props 94.5 91 arc-dlg'
run rect 'layer $L_FSILK; tb $RT_RECT; click 91 91; move 96 93.5; shot rect-prev; click 96 93.5; key Escape; props 91 92 rect-dlg'
run rect-cu 'tb $RT_RECT; click 91 91; click 96 93.5; key Escape; props 91 92 rect-cu-dlg'
run circle 'layer $L_FSILK; tb $RT_CIRCLE; click 93 92; click 94.5 92; key Escape; props 94.5 92 circle-dlg'
run poly 'layer $L_FSILK; tb $RT_POLY; click 91 91; click 96 91; move 94 93.5; shot poly-prev; click 94 93.5; key Return; key Escape; props 93.5 91 poly-dlg'
run poly-cu 'tb $RT_POLY; click 91 91; click 96 91; click 94 93.5; key Return; key Escape; props 93.5 91 poly-cu-dlg'
run bezier 'layer $L_FSILK; tb $RT_BEZIER; click 91 93; shot bezier-1; click 96 93; shot bezier-2; move 92 91; shot bezier-3m; click 92 91; shot bezier-3; move 95 91; shot bezier-4m; click 95 91; shot bezier-4; key Escape; key Escape'
# 旋轉中心：矩形、多邊形、線（單選按 R）
run rot-rect 'layer $L_FSILK; tb $RT_RECT; click 91 91; click 96 93.5; key Escape; key Escape; click 91 92; key r'
run rot-poly 'layer $L_FSILK; tb $RT_POLY; click 91 91; click 96 91; click 94 93.5; key Return; key Escape; key Escape; click 93.5 91; key r'
run rot-line 'layer $L_FSILK; tb $RT_LINE; click 91 91; click 96 93; key Escape; key Escape; click 93.5 92; key r'
run flip-rect 'layer $L_FSILK; tb $RT_RECT; click 91 91; click 96 93.5; key Escape; key Escape; click 91 92; key f'

# ── 文字 ──
run text 'layer $L_FSILK; tb $RT_TEXT; click 93 92; dlg text-new; xdotool type --delay 80 HELLO; sleep 1; key Return; sleep 1; shot text-after; key Escape; props 93 92 text-dlg'
run text-cu 'tb $RT_TEXT; click 93 92; dlg text-cu-new; xdotool type --delay 80 CU; sleep 1; key Return; sleep 1; key Escape; props 93 92 text-cu-dlg'
run text-b 'layer $L_BCU; tb $RT_TEXT; click 93 92; dlg text-b-new; xdotool type --delay 80 BK; sleep 1; key Return; sleep 1; key Escape'
run tbox 'layer $L_FSILK; tb $RT_TBOX; click 91 91; move 96 93.5; shot tbox-prev; click 96 93.5; dlg tbox-new; xdotool type --delay 80 TB; sleep 1; press "$T" OK; shot tbox-after; key Escape; props 91 92 tbox-dlg'
run table 'layer $L_FSILK; tb $RT_TABLE; click 91 91; shot table-1; move 96 93.5; shot table-prev; click 96 93.5; dlg table-new && press "$T" OK; shot table-after; key Escape; key Escape'
run barcode 'layer $L_FSILK; menu "Place/Add Barcode"; shot barcode-1; click 93 92; dlg barcode-new; press "$T" OK; key Escape; key Escape'
run point 'layer $L_FSILK; menu "Place/Place Point"; click 93 92; shot point-1; key Escape; key Escape'

# ── 標註（作用層 F.Silkscreen；User.Drawings 另一個）──
run dim-orth 'layer $L_FSILK; menu "Place/Draw Dimensions/Draw Orthogonal Dimensions"; click 91 93; click 96 92; move 96 91; shot dim-orth-prev; click 96 91; key Escape; key Escape; props 93.5 91 dim-orth-dlg'
run dim-al 'layer $L_FSILK; menu "Place/Draw Dimensions/Draw Aligned Dimensions"; click 91 93; click 96 93; move 96 91.5; shot dim-al-prev; click 96 91.5; key Escape; key Escape; props 93.5 91.5 dim-al-dlg'
run dim-al-dwgs 'layer $L_DWGS; menu "Place/Draw Dimensions/Draw Aligned Dimensions"; click 91 93; click 96 93; click 96 91.5; key Escape; key Escape'
run dim-ctr 'layer $L_FSILK; menu "Place/Draw Dimensions/Draw Center Dimensions"; click 93 92; move 94.5 92; shot dim-ctr-prev; click 94.5 92; key Escape; key Escape'
run dim-rad 'layer $L_FSILK; tb $RT_CIRCLE; click 93 92; click 94.5 92; key Escape; key Escape; menu "Place/Draw Dimensions/Draw Radial Dimensions"; click 94.5 92; shot dim-rad-1; move 96.5 91; shot dim-rad-prev; click 96.5 91; shot dim-rad-2; key Escape; key Escape; props 96.5 91 dim-rad-dlg'
run leader 'layer $L_FSILK; menu "Place/Draw Dimensions/Draw Leaders"; click 92 93; move 95 91; shot leader-prev; click 95 91; shot leader-2; dlg leader-new && { xdotool type --delay 80 LEAD; sleep 1; press "$T" OK; }; shot leader-after; key Escape; key Escape'

# ── 覆銅與規則區域 ──
run zone 'tb $RT_ZONE; click 91 91; dlg zone-new && press "$T" OK; sleep 1; click 96 91; click 96 93.5; move 91 93.5; shot zone-prev; dclick 91 93.5; key Escape; key Escape'
run zone-gnd 'layer $L_BCU; tb $RT_ZONE; click 91 91; dlg zone-gnd-new && press "$T" OK; sleep 1; click 96 91; click 96 93.5; dclick 91 93.5; key Escape; key Escape'
run zone-silk 'layer $L_FSILK; tb $RT_ZONE; click 91 91; dlg zone-silk-new && press "$T" OK; sleep 1; click 96 91; click 96 93.5; dclick 91 93.5; key Escape; key Escape'
run rule 'tb $RT_RULE; click 91 91; dlg rule-new && press "$T" OK; sleep 1; click 96 91; click 96 93.5; dclick 91 93.5; key Escape; key Escape'
run zone-props 'click 102.05 104; key e; dlg zone-props-dlg; key Escape'

pkill -9 pcbnew; sleep 2
ls -la /out/pcb9-* >&2
