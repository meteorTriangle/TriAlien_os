#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的繪圖工具，第二段（15-D）：多邊形怎麼收尾（rec-pcb9 的 Return 沒有存出多邊形）、
# 銅層圖形設網路與鎖定（對話框改值後存檔看格式）、各種圖形選取時的 Properties 面板（左側截圖 pcb10-pn-*.png）。
# 執行方式：sh runrec.sh rec-pcb10.sh ["名稱 …"]
P=pcb10
. /t/pcbdraw-lib.sh

# ── 多邊形收尾 ──
run poly-dbl 'layer $L_FSILK; tb $RT_POLY; click 91 91; click 96 91; dclick 94 93.5; shot poly-dbl-after; key Escape; props 93.5 91 poly-dlg'
run poly-end 'layer $L_FSILK; tb $RT_POLY; click 91 91; click 96 91; click 94 93.5; key End; shot poly-end-after; key Escape'
run poly-ret 'layer $L_FSILK; tb $RT_POLY; click 91 91; click 96 91; click 94 93.5; key Return; shot poly-ret-after'
run poly-first 'layer $L_FSILK; tb $RT_POLY; click 91 91; click 96 91; click 94 93.5; click 91 91; shot poly-first-after; key Escape'
run poly-cu 'tb $RT_POLY; click 91 91; click 96 91; dclick 94 93.5; key Escape; props 93.5 91 poly-cu-dlg'
run rot-poly 'layer $L_FSILK; tb $RT_POLY; click 91 91; click 96 91; dclick 94 93.5; key Escape; key Escape; click 93.5 91; key r'
run flip-poly 'layer $L_FSILK; tb $RT_POLY; click 91 91; click 96 91; dclick 94 93.5; key Escape; key Escape; click 93.5 91; key f'

# ── 銅層圖形的網路、鎖定 ──
run ln-net 'tb $RT_LINE; click 91 91; click 96 91; key Escape; key Escape; click 93.5 91; key e; dlg ln-net-dlg; dlgclick 420 328; shot ln-net-pop; xdotool type --delay 120 GND; sleep 1; shot ln-net-typed; key Return; sleep 1; shot ln-net-sel; press "$T" OK'
run ln-lock 'layer $L_FSILK; tb $RT_LINE; click 91 91; click 96 91; key Escape; key Escape; click 93.5 91; key e; dlg ln-lock-dlg; press "$T" Locked; press "$T" OK'
run rect-lock 'layer $L_FSILK; tb $RT_RECT; click 91 91; click 96 93.5; key Escape; key Escape; click 91 92; key e; dlg rect-lock-dlg; press "$T" Locked; press "$T" OK'
run circle-lock 'layer $L_FSILK; tb $RT_CIRCLE; click 93 92; click 94.5 92; key Escape; key Escape; click 94.5 92; key e; dlg circle-lock-dlg; press "$T" Locked; press "$T" OK'

# ── 文字：工具列按下去就開 Text Properties（rec-pcb9 text-new：位置是當時游標所在），文字欄是多行（Return 換行），
# 按 OK 之後文字跟著游標走，點一下放下 ──
run text 'layer $L_FSILK; move 93 92; tb $RT_TEXT; dlg text-new; xdotool type --delay 80 HELLO; sleep 1; press "$T" OK; move 93 92; shot text-follow; click 93 92; shot text-placed; key Escape; props 93 92 text-dlg'
run text-cu 'move 93 92; tb $RT_TEXT; dlg text-cu-new; xdotool type --delay 80 CU; sleep 1; press "$T" OK; move 93 92; click 93 92; key Escape'
run text-b 'layer $L_BCU; move 93 92; tb $RT_TEXT; dlg text-b-new; xdotool type --delay 80 BK; sleep 1; press "$T" OK; move 93 92; click 93 92; key Escape'
run text-2line 'layer $L_FSILK; move 93 92; tb $RT_TEXT; dlg text-2-new; xdotool type --delay 80 AB; key Return; xdotool type --delay 80 CD; sleep 1; press "$T" OK; move 93 92; click 93 92; key Escape'
run text-hk 'layer $L_FSILK; move 93 92; key ctrl+shift+t; dlg text-hk-new; xdotool type --delay 80 HK; sleep 1; press "$T" OK; shot text-hk-follow; move 94 92.5; click 94 92.5; key Escape'
run text-props 'click 102.5 91.5; key e; dlg text-props-dlg; key Escape'
run tbox 'layer $L_FSILK; tb $RT_TBOX; click 91 91; move 96 93.5; click 96 93.5; dlg tbox-new; xdotool type --delay 80 TB; sleep 1; press "$T" OK; shot tbox-after; key Escape; props 91 92 tbox-dlg'
run tbox-cu 'tb $RT_TBOX; click 91 91; click 96 93.5; dlg tbox-cu-new; xdotool type --delay 80 CU; sleep 1; press "$T" OK; key Escape'

# ── Properties 面板 ──
run pn-line 'layer $L_FSILK; tb $RT_LINE; click 91 91; click 96 93; key Escape; key Escape; click 93.5 92; panel pn-line'
run pn-line-cu 'tb $RT_LINE; click 91 91; click 96 91; key Escape; key Escape; click 93.5 91; panel pn-line-cu'
run pn-rect 'layer $L_FSILK; tb $RT_RECT; click 91 91; click 96 93.5; key Escape; key Escape; click 91 92; panel pn-rect'
run pn-circle 'layer $L_FSILK; tb $RT_CIRCLE; click 93 92; click 94.5 92; key Escape; key Escape; click 94.5 92; panel pn-circle'
run pn-arc 'layer $L_FSILK; tb $RT_ARC; click 93 92.5; click 95 92.5; click 93 90.5; key Escape; key Escape; click 94.5 91; panel pn-arc'
run pn-poly 'layer $L_FSILK; tb $RT_POLY; click 91 91; click 96 91; dclick 94 93.5; key Escape; key Escape; click 93.5 91; panel pn-poly'
run pn-text 'click 102.5 91.5; panel pn-text'
run pn-zone 'click 102.05 104; panel pn-zone'
run pn-edge 'click 90 100; panel pn-edge'
run pn-dim 'layer $L_FSILK; menu "Place/Draw Dimensions/Draw Aligned Dimensions"; click 91 93; click 96 93; click 96 91.5; key Escape; key Escape; click 93.5 91.5; panel pn-dim'

# ── 覆銅區對話框的另外兩頁、設網路的覆銅區、標註的屬性對話框（rec-pcb9 dim-orth 的 E 點空了）──
redump() { $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
run zone-tabs 'click 102.05 104; key e; dlg zone-tabs-1 && { dlgclick 436 184; redump zone-tabs-2; dlgclick 564 184; redump zone-tabs-3; dlgclick 259 434; redump zone-smooth-pop; key Escape; }; key Escape'
run zone-net 'tb $RT_ZONE; click 91 91; dlg zone-net-new && { dlgclick 600 117; xdotool type --delay 120 GND; sleep 1; key Return; sleep 1; redump zone-net-typed; press "$T" OK; }; sleep 1; click 96 91; click 96 93.5; dclick 91 93.5; key Escape; key Escape'
run zone-2l 'tb $RT_ZONE; click 91 91; dlg zone-2l-new && { dlgclick 23 128; redump zone-2l-checked; press "$T" OK; }; sleep 1; click 96 91; click 96 93.5; dclick 91 93.5; key Escape; key Escape'
run rule-props 'tb $RT_RULE; click 91 91; dlg rule-new2 && { dlgclick 416 138; redump rule-placement; press "$T" OK; }; sleep 1; click 96 91; click 96 93.5; dclick 91 93.5; key Escape; key Escape; props 91 92 rule-dlg'
run dim-orth-props 'layer $L_FSILK; menu "Place/Draw Dimensions/Draw Orthogonal Dimensions"; click 91 93; click 96 92; click 96 91; key Escape; key Escape; props 94.9 92.5 dim-orth-dlg; click 94.9 92.5; panel pn-dim-orth'
run dim-ctr-props 'layer $L_FSILK; menu "Place/Draw Dimensions/Draw Center Dimensions"; click 93 92; click 94.5 92; key Escape; key Escape; props 94.5 92 dim-ctr-dlg'
run leader-props 'layer $L_FSILK; menu "Place/Draw Dimensions/Draw Leaders"; click 92 93; click 95 91; dlg leader-new2 && press "$T" OK; key Escape; key Escape; props 93.5 92 leader-dlg'
run point-props 'layer $L_FSILK; menu "Place/Place Point"; click 93 92; key Escape; key Escape; props 93 92 point-dlg; click 93 92; panel pn-point'
run table-props 'layer $L_FSILK; tb $RT_TABLE; click 91 91; click 96 93.5; dlg table-new2 && press "$T" OK; key Escape; key Escape; click 91.2 91.2; panel pn-table; key e; dlg table-dlg; key Escape'
run barcode-props 'layer $L_FSILK; menu "Place/Add Barcode"; click 93 92; dlg barcode-new2 && { xdotool type --delay 80 AB12; sleep 1; press "$T" OK; }; key Escape; key Escape; click 93 92; panel pn-barcode'

pkill -9 pcbnew; sleep 2
ls -la /out/pcb10-* >&2
