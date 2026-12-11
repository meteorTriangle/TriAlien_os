#!/bin/sh
# KiCad 10.0.8：佈線的線寬與過孔尺寸、佈線中的右鍵選單（16-D1）。closeup 板，rules sizes 版（預定義線寬 0.25／0.5／0.8、
# 過孔 0.8/0.4、1.0/0.5；N1 是 Power 類別）。
# W／Shift+W、'／\ 循環到頭時怎麼辦（frame 讀 Track／Via 下拉）、佈線中換線寬時線頭與已固定的段、Q（Custom Track/Via Size
# 對話框）、佈線中與待命時按右鍵的選單（ctx 讀出整個選單與子選單）。
# 執行方式：sh runrec.sh rec-pcb62.sh ["名稱 …"]
P=pcb62
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
# typ <文字>：在目前的焦點輸入
typ() { xdotool type --delay 80 "$1"; sleep 0.8; }

board rules sizes
# 選取工具時連按 W 四次、Shift+W 一次，每次讀下拉；最後佈一條看用哪個線寬
run wcyc "key w; frame wcyc-1; key w; frame wcyc-2; key w; frame wcyc-3; key w; frame wcyc-4; key shift+w; frame wcyc-5; start 96 106; glide 96 106 104 106; dclick 104 106; key Escape"
# 一樣，往回：Shift+W 兩次
run wback "key shift+w; frame wback-1; key shift+w; frame wback-2; start 96 106; glide 96 106 104 106; dclick 104 106; key Escape"
# 佈線中換線寬：U1.2 出發，W 兩次、點擊，下一段 Shift+W
run wroute "start 93 96; glide 93 96 100 96; key w; frame wroute-w1; key w; frame wroute-w2; click 100 96; glide 100 96 104 98; key shift+w; frame wroute-sw; dclick 104 98; key Escape"
# N1（Power 0.4）從焊盤出發後按 W：user choice 蓋過 netclass 嗎
run wpow "start 93 94; glide 93 94 100 94; key w; frame wpow-w; dclick 100 94; key Escape"
# 過孔尺寸：' 三次、\ 一次，每次讀下拉；佈線中按 V 放一個過孔
run vcyc "key apostrophe; frame vcyc-1; key apostrophe; frame vcyc-2; key apostrophe; frame vcyc-3; key backslash; frame vcyc-4; start 96 106; glide 96 106 100 106; key v; click 100 106; glide 100 106 104 106; dclick 104 106; key Escape"
# Q：Custom Track/Via Size 對話框（讀出控制項後取消）
run qdlg "start 96 106; glide 96 106 100 106; key q; dlg qdlg; key Escape; frame qdlg-after; key Escape; key Escape"
# Q：直接打 0.33 按 Enter（焦點在線寬欄的話），再佈下去
run qset "start 96 106; glide 96 106 100 106; key q; dlg qset-dlg; key ctrl+a; typ 0.33; key Return; frame qset-after; glide 100 106 104 106; dclick 104 106; key Escape"
# 佈線中按右鍵（游標在線頭），讀選單
run ctxr "start 96 106; glide 96 106 100 106; ctx ctxr; frame ctxr-after; key Escape; key Escape"
# 佈線工具待命時（從工具列進入、還沒開始）按右鍵
run ctxi "tb 245; ctx ctxi 100 106; key Escape"
# 補錄（wroute／wpow 佈線中第一下 W 沒有作用）：佈線中連按 W 三次、只按 Shift+W、先在待命時選 0.25 再佈線按 W、
# 佈線中按 '，結束佈線後再按 W
run wr3 "start 96 106; glide 96 106 100 106; key w; frame wr3-1; key w; frame wr3-2; key w; frame wr3-3; dclick 100 106; key Escape; key w; frame wr3-post"
run wrsw "start 96 106; glide 96 106 100 106; key shift+w; frame wrsw-1; key shift+w; frame wrsw-2; dclick 100 106; key Escape"
run wrpre "key w; start 96 106; glide 96 106 100 106; key w; frame wrpre-1; dclick 100 106; key Escape"
run vr "start 96 106; glide 96 106 100 106; key apostrophe; frame vr-1; key apostrophe; frame vr-2; key v; click 100 106; glide 100 106 104 106; dclick 104 106; key Escape"
# 第二次佈線（同一次開啟）：第一次結束後再開始，第一下 W 還是沒作用嗎
run wtwice "start 96 106; glide 96 106 100 106; dclick 100 106; key Escape; start 96 108; glide 96 108 100 108; key w; frame wtwice-1; dclick 100 108; key Escape"
# 從既有走線出發（工具列的 Automatically select track width 預設按下）：先佈一條 0.25 的線，再選 0.5，從它的端點接著佈
run wauto "key w; start 96 106; glide 96 106 100 106; dclick 100 106; key w; frame wauto-0; start 100 106; glide 100 106 104 106; frame wauto-1; dclick 104 106; key Escape"
# 一樣，但先把 Automatically select track width 關掉（工具列按鈕 (226,100)）
run wnoauto "xdotool mousemove 226 100; sleep 0.4; xdotool click 1; sleep 1; key w; start 96 106; glide 96 106 100 106; dclick 100 106; key w; frame wnoauto-0; start 100 106; glide 100 106 104 106; frame wnoauto-1; dclick 104 106; key Escape; xdotool mousemove 226 100; sleep 0.4; xdotool click 1; sleep 1"
# Q 對話框的初值：Power 網路（線寬 0.4）佈線中按 Q；選了 0.5 之後在待命時按 Q
run qpow "start 93 94; glide 93 94 100 94; key q; dlg qpow; key Escape; key Escape; key Escape"
run qidle "key w; key w; key apostrophe; tb 245; key q; dlg qidle; key Escape; key Escape"
# Q 設定線寬與過孔（Tab 到下一欄），放過孔，再按 Q 看初值；Q 之後按 W 下拉跳到哪
run qvia "start 96 106; glide 96 106 100 106; key q; dlg qvia-dlg; key ctrl+a; typ 0.33; key Tab; key ctrl+a; typ 0.9; key Tab; key ctrl+a; typ 0.45; key Return; key v; click 100 106; glide 100 106 104 106; key q; dlg qvia-dlg2; key Escape; dclick 104 106; key Escape"
run qw "start 96 106; glide 96 106 100 106; key q; dlg qw-dlg; key ctrl+a; typ 0.33; key Return; key w; frame qw-1; dclick 100 106; key Escape"
# 右鍵 → Select Track/Via Width 的各項（標籤本身有 /，路徑用「 > 」分隔）
run ctxw "start 96 106; glide 96 106 100 106; ctxdo ctxw 'Select Track/Via Width > Track 0.8000 mm'; frame ctxw-after; ctx ctxw-2; glide 100 106 104 106; dclick 104 106; key Escape"
run ctxv "start 96 106; glide 96 106 100 106; ctxdo ctxv 'Select Track/Via Width > Via 1.0000 mm, hole 0.5000 mm'; frame ctxv-after; key v; click 100 106; glide 100 106 104 106; dclick 104 106; key Escape"
run ctxnc "key w; key w; start 93 94; glide 93 94 100 94; ctxdo ctxnc 'Select Track/Via Width > Use Net Class Values'; frame ctxnc-after; ctx ctxnc-2; dclick 100 94; key Escape"
run ctxcu "start 96 106; glide 96 106 100 106; ctxdo ctxcu 'Select Track/Via Width > Use Custom Values…'; dlg ctxcu-dlg; key ctrl+a; typ 0.44; key Return; frame ctxcu-after; ctx ctxcu-2; dclick 100 106; key Escape"
run ctxst "start 96 106; glide 96 106 100 106; ctxdo ctxst 'Select Track/Via Width > Use Starting Track Width'; frame ctxst-after; ctx ctxst-2; dclick 100 106; key Escape"
# 右鍵選了 0.8 之後再按 W：還會吃掉第一下嗎
run ctxww "start 96 106; glide 96 106 100 106; ctxdo ctxww 'Select Track/Via Width > Track 0.8000 mm'; key w; frame ctxww-1; dclick 100 106; key Escape"
# 選取工具時（不在佈線中）W 之後、佈線中按 W 之後的選單勾選
run ctxw2 "key w; start 96 106; glide 96 106 100 106; ctx ctxw2-a; key w; ctx ctxw2-b; dclick 100 106; key Escape"
echo finished
