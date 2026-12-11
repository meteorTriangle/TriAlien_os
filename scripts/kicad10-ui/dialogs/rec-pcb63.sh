#!/bin/sh
# KiCad 10.0.8：過孔種類、換層、層對、多層板（16-E1／E2）。routedemo.py quad 板（F.Cu、In1.Cu、In2.Cu、B.Cu，rules 版：
# Default 類別過孔 0.6/0.3、微孔 0.3/0.1，預定義過孔 0.8/0.4）：
#   V1：S1 F 面 SMD (92.5,95) → T1 B 面 SMD (112.5,95)；V2：S2 F 面 SMD (92.5,100) → T2 通孔 (112.5,100)；
#   V3：S3 (92.5,105) → T3 通孔 (112.5,105)；H1 通孔 (102.5,108)。
# V／Alt+Shift+V／Ctrl+V 在 F 面、內層、B 面各放一次（存檔看 (via blind …)／(via micro …) 跨哪些層），佈線中與待命時
# 按 +／−／PgUp／PgDn（frame 讀 Layer 下拉），<／Alt+< 與右鍵的 Select Layer and Place Micro Via（dlg 讀對話框），
# Route › Set Layer Pair… 對話框、Shift+V；最後幾個在六層板（quad six）上。
# 執行方式：sh runrec.sh rec-pcb63.sh ["名稱 …"]
P=pcb63
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
# typ <文字>：在目前的焦點輸入
typ() { xdotool type --delay 80 "$1"; sleep 0.8; }

board rules quad
# 一般過孔（V）：S1 出發，(100,95) 放過孔，接到 T1（B 面）
run thru "start 92.5 95; glide 92.5 95 100 95; key v; frame thru-v; click 100 95; glide 100 95 112.5 95; dclick 112.5 95; key Escape"
# 盲埋孔（Alt+Shift+V）與微孔（Ctrl+V），F 面出發
run blind "start 92.5 95; glide 92.5 95 100 95; key alt+shift+v; frame blind-v; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
run micro "start 92.5 95; glide 92.5 95 100 95; key ctrl+v; frame micro-v; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
# B 面 SMD T1 出發
run blindb "start 112.5 95; glide 112.5 95 106 95; key alt+shift+v; frame blindb-v; click 106 95; glide 106 95 100 95; dclick 100 95; key Escape"
run microb "start 112.5 95; glide 112.5 95 106 95; key ctrl+v; frame microb-v; click 106 95; glide 106 95 100 95; dclick 100 95; key Escape"
# 作用層先用 + 換到 In1.Cu，從通孔 T2 出發（在內層佈線），中途按 V、Alt+Shift+V、Ctrl+V
run in1 "key plus; frame in1-0; start 112.5 100; glide 112.5 100 106 100; frame in1-r; dclick 106 100; key Escape"
run in1v "key plus; start 112.5 100; glide 112.5 100 106 100; key v; frame in1v-v; click 106 100; glide 106 100 100 100; dclick 100 100; key Escape"
run in1b "key plus; start 112.5 100; glide 112.5 100 106 100; key alt+shift+v; frame in1b-v; click 106 100; glide 106 100 100 100; dclick 100 100; key Escape"
run in1m "key plus; start 112.5 100; glide 112.5 100 106 100; key ctrl+v; frame in1m-v; click 106 100; glide 106 100 100 100; dclick 100 100; key Escape"
# 佈線中按 +／−（換到下一層／上一層並放過孔？）
run plusr "start 92.5 95; glide 92.5 95 98 95; key plus; frame plusr-1; click 98 95; glide 98 95 102 95; key plus; frame plusr-2; click 102 95; glide 102 95 106 95; key plus; frame plusr-3; click 106 95; glide 106 95 110 95; dclick 110 95; key Escape"
run minusr "start 92.5 95; glide 92.5 95 98 95; key minus; frame minusr-1; click 98 95; glide 98 95 102 95; key minus; frame minusr-2; click 102 95; glide 102 95 106 95; dclick 106 95; key Escape"
# 佈線中 PgDn、PgUp
run pgr "start 92.5 95; glide 92.5 95 100 95; key Next; frame pgr-1; click 100 95; glide 100 95 106 95; key Prior; frame pgr-2; click 106 95; glide 106 95 110 95; dclick 110 95; key Escape"
# 待命時 +／− 依序換作用層（讀 Layer 下拉）
run plusi "key plus; frame plusi-1; key plus; frame plusi-2; key plus; frame plusi-3; key plus; frame plusi-4; key minus; frame plusi-5; key minus; frame plusi-6"
# Shift+V（層對預設循環），沒有設過預設時：待命與佈線中
run shiftv "key shift+v; frame shiftv-1; start 92.5 95; glide 92.5 95 100 95; key shift+v; frame shiftv-2; key Escape; key Escape"
# Route › Set Layer Pair… 對話框（讀出後取消）
run pairdlg "menu 'Route/Set Layer Pair...'; dlg pairdlg; key Escape"
# 佈線中 <、Alt+<、右鍵 Select Layer and Place Micro Via...（讀出對話框後取消）
run sel "start 92.5 95; glide 92.5 95 100 95; key less; dlg sel; key Escape; frame sel-after; key Escape; key Escape"
run selb "start 92.5 95; glide 92.5 95 100 95; key alt+less; dlg selb; key Escape; frame selb-after; key Escape; key Escape"
run selm "start 92.5 95; glide 92.5 95 100 95; ctxdo selm 'Select Layer and Place Micro Via...'; dlg selm-dlg; key Escape; frame selm-after; key Escape; key Escape"
# 待命時（選取工具）按 <
run seli "key less; dlg seli; key Escape; frame seli-after"

board rules quad six
# 六層板：待命時 + 走一圈、PgDn／PgUp，佈線中 + 三次
run sixopen "frame sixopen; key plus; frame six-p1; key plus; frame six-p2; key plus; frame six-p3; key plus; frame six-p4; key plus; frame six-p5; key plus; frame six-p6; key Next; frame six-pgdn; key Prior; frame six-pgup"
run sixr "start 92.5 95; glide 92.5 95 96 95; key plus; frame sixr-1; click 96 95; glide 96 95 100 95; key plus; frame sixr-2; click 100 95; glide 100 95 104 95; key minus; frame sixr-3; click 104 95; glide 104 95 108 95; dclick 108 95; key Escape"
# 六層板：In2.Cu 上按 Alt+Shift+V（層對預設 F.Cu／B.Cu）
run sixb "key plus; key plus; start 112.5 100; glide 112.5 100 106 100; key alt+shift+v; frame sixb-v; click 106 100; glide 106 100 100 100; dclick 100 100; key Escape"
echo finished

# 第二輪（看過對話框之後，16-E2）：Select Layer 對話框以游標為中心、列高 25（第一列中心在對話框內 (65,47)），
# Select Copper Layer Pair 的勾選框：上層欄 (26, 64+25i)、下層欄 (148, 64+25i)，加入預設的箭頭 (297,92)，OK (569,187)
board rules quad
# <：點 In2.Cu（第三列）；Alt+<：點 In2.Cu（列表沒有目前的 F.Cu，第二列）；右鍵的微孔：點 In1.Cu（第一列）
run selc "start 92.5 95; glide 92.5 95 100 95; key less; dlg selc-dlg; dlgclick 65 97; frame selc-after; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
run selbc "start 92.5 95; glide 92.5 95 100 95; key alt+less; dlg selbc-dlg; dlgclick 65 72; frame selbc-after; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
run selmc "start 92.5 95; glide 92.5 95 100 95; ctxdo selmc 'Select Layer and Place Micro Via...'; dlg selmc-dlg; dlgclick 65 47; frame selmc-after; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
# < 對話框按 Enter；< 選目前這一層（F.Cu）
run selret "start 92.5 95; glide 92.5 95 100 95; key less; dlg selret-dlg; key Return; frame selret-after; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
run selsame "start 92.5 95; glide 92.5 95 100 95; key less; dlg selsame-dlg; dlgclick 65 47; frame selsame-after; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
# In1.Cu 上按 Alt+< 與 <（列出哪些層）
run sel1 "key plus; start 112.5 100; glide 112.5 100 106 100; key alt+less; dlg sel1; key Escape; key less; dlg sel1t; key Escape; key Escape; key Escape"
# 選了預定義過孔 0.8/0.4 之後的盲埋孔與微孔用哪個尺寸
run blindsz "key apostrophe; start 92.5 95; glide 92.5 95 100 95; key alt+shift+v; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
run microsz "key apostrophe; start 92.5 95; glide 92.5 95 100 95; key ctrl+v; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
# Set Layer Pair：上 In1.Cu、下 In2.Cu，OK；In1 上 V、Alt+Shift+V（埋孔？）、Ctrl+V
run pair12 "menu 'Route/Set Layer Pair...'; dlg pair12-dlg; dlgclick 26 89; dlgclick 148 114; shot pair12-set; dlgclick 569 187; frame pair12-after; key plus; start 112.5 100; glide 112.5 100 106 100; key v; frame pair12-v; click 106 100; glide 106 100 100 100; dclick 100 100; key Escape"
run pair12b "menu 'Route/Set Layer Pair...'; dlg pair12b-dlg; dlgclick 26 89; dlgclick 148 114; dlgclick 569 187; key plus; start 112.5 100; glide 112.5 100 106 100; key alt+shift+v; frame pair12b-v; click 106 100; glide 106 100 100 100; dclick 100 100; key Escape"
run pair12m "menu 'Route/Set Layer Pair...'; dlg pair12m-dlg; dlgclick 26 89; dlgclick 148 114; dlgclick 569 187; key plus; start 112.5 100; glide 112.5 100 106 100; key ctrl+v; frame pair12m-v; click 106 100; glide 106 100 100 100; dclick 100 100; key Escape"
# 層對 F.Cu／In2.Cu：S1 出發按 Alt+Shift+V；在 B.Cu（不在層對裡）按 V
run pairf2 "menu 'Route/Set Layer Pair...'; dlg pairf2-dlg; dlgclick 148 114; dlgclick 569 187; frame pairf2-after; start 92.5 95; glide 92.5 95 100 95; key alt+shift+v; frame pairf2-v; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
run pairf2b "menu 'Route/Set Layer Pair...'; dlg pairf2b-dlg; dlgclick 148 114; dlgclick 569 187; start 112.5 95; glide 112.5 95 106 95; key v; frame pairf2b-v; click 106 95; glide 106 95 100 95; dclick 100 95; key Escape"
# 層對預設：加兩組（In1/In2、F/In2），OK 之後 Shift+V 循環三次，再開對話框看
run preset "menu 'Route/Set Layer Pair...'; dlg preset-dlg; dlgclick 26 89; dlgclick 148 114; dlgclick 297 92; shot preset-1; dlgclick 26 64; dlgclick 297 92; shot preset-2; dlgclick 569 187; frame preset-after; key shift+v; frame preset-sv1; key shift+v; frame preset-sv2; key shift+v; frame preset-sv3; menu 'Route/Set Layer Pair...'; dlg preset-dlg2; key Escape"
for f in kicad_pro kicad_prl; do [ -f /tmp/cu/preset/closeup.$f ] && cp /tmp/cu/preset/closeup.$f /out/$P-preset.$f; [ -f /tmp/cu/pair12/closeup.$f ] && cp /tmp/cu/pair12/closeup.$f /out/$P-pair12.$f; done
echo finished2

# 第三輪（16-E2）：預設的 Label 欄與 Ena 勾選（存檔的鍵名、Shift+V 跳過停用的？）；Select Layer 第二次開在哪裡；
# V 按兩下、V 之後按 Alt+Shift+V、V 之後按 +
board rules quad
run presetlbl "menu 'Route/Set Layer Pair...'; dlg presetlbl-dlg; dlgclick 26 89; dlgclick 148 114; dlgclick 297 92; dlgclick 597 87; typ inner; key Return; shot presetlbl-1; dlgclick 26 64; dlgclick 297 92; dlgclick 341 87; shot presetlbl-2; dlgclick 569 187; frame presetlbl-after; key shift+v; frame presetlbl-sv1; key shift+v; frame presetlbl-sv2; key shift+v; frame presetlbl-sv3; menu 'Route/Set Layer Pair...'; dlg presetlbl-dlg2; key Escape"
[ -f /tmp/cu/presetlbl/closeup.kicad_pro ] && cp /tmp/cu/presetlbl/closeup.kicad_pro /out/$P-presetlbl.kicad_pro
run selpos "start 92.5 95; glide 92.5 95 100 95; key less; dlg selpos-1; key Escape; glide 100 95 104 99; key less; dlg selpos-2; key Escape; key Escape; key Escape"
run vtwice "start 92.5 95; glide 92.5 95 100 95; key v; key v; frame vtwice-v; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
run vthenb "start 92.5 95; glide 92.5 95 100 95; key v; key alt+shift+v; frame vthenb-v; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
run vplus "start 92.5 95; glide 92.5 95 100 95; key v; key plus; frame vplus-v; click 100 95; glide 100 95 106 95; dclick 106 95; key Escape"
echo finished3
