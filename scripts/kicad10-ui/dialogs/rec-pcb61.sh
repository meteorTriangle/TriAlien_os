#!/bin/sh
# KiCad 10.0.8：佈線的轉角模式與弧形走線（16-C1）。Ctrl+W（45）、Ctrl+Alt+W（90）、Ctrl+Shift+W（弧 45）、Alt+W（弧 90）、
# Ctrl+/（依序切換）；存檔看 90° 的兩段與 `(arc …)` 的 start／mid／end（不同的 dx、dy 推半徑規則），截圖看訊息面板的
# Corner Style。closeup 板（沒有 rules，線寬 0.2）的空白處 (96～104, 103～110)，與 obst 板（rules）的 Walk around。
# 執行方式：sh runrec.sh rec-pcb61.sh ["名稱 …"]
P=pcb61
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }

board
# 90°：dx 8、dy 4（f1 的軌跡）；再按 / 換姿態；先往下 2 mm 的軌跡
run m90 "start 96 106; key ctrl+alt+w; glide 96 106 104 110; frame m90-mid; dclick 104 110; key Escape"
run m90p "start 96 106; key ctrl+alt+w; glide 96 106 104 110; key slash; frame m90p-mid; dclick 104 110; key Escape"
run m90t "start 96 106; key ctrl+alt+w; glide 96 106 96 108; glide 96 108 104 110; frame m90t-mid; dclick 104 110; key Escape"
# 弧 45：三種 dx／dy（8/4、7/6 先斜、8/1），再按 / 換姿態
run a45 "start 96 106; key ctrl+shift+w; glide 96 106 104 110; frame a45-mid; dclick 104 110; key Escape"
run a45p "start 96 106; key ctrl+shift+w; glide 96 106 104 110; key slash; frame a45p-mid; dclick 104 110; key Escape"
run a45b "start 96 104; key ctrl+shift+w; glide 96 104 103 110; frame a45b-mid; dclick 103 110; key Escape"
run a45c "start 96 103; key ctrl+shift+w; glide 96 103 104 104; frame a45c-mid; dclick 104 104; key Escape"
# 弧 90：dx/dy 8/4、3/6、8/1
run a90 "start 96 106; key alt+w; glide 96 106 104 110; frame a90-mid; dclick 104 110; key Escape"
run a90b "start 96 104; key alt+w; glide 96 104 99 110; frame a90b-mid; dclick 99 110; key Escape"
run a90c "start 96 103; key alt+w; glide 96 103 104 104; frame a90c-mid; dclick 104 104; key Escape"
# 弧 45：中途點擊固定（斜線結尾）後再往右上，存檔看固定下來的弧與下一段
run acl "start 96 103; key ctrl+shift+w; glide 96 103 100 107; click 100 107; frame acl-fixed; glide 100 107 108 105; frame acl-mid; dclick 108 105; key Escape"
# 弧 45：從焊盤 U1.2 到 J1.2（x2 的軌跡），點在焊盤上完成
run apad "start 93 96; key ctrl+shift+w; glide 93 96 110 100; frame apad-mid; click 110 100; key Escape; key Escape"
# Ctrl+/ 連按四次，每次截圖看 Corner Style；最後的模式存檔
run cyc "start 96 106; glide 96 106 104 110; frame cyc-0; key ctrl+slash; frame cyc-1; key ctrl+slash; frame cyc-2; key ctrl+slash; frame cyc-3; key ctrl+slash; frame cyc-4; key ctrl+slash; frame cyc-5; dclick 104 110; key Escape"
# 選取工具時按 Ctrl+Alt+W，再開始佈線
run pre "key ctrl+alt+w; start 96 106; glide 96 106 104 110; frame pre-mid; dclick 104 110; key Escape"
# 第一條在 90° 完成、離開工具後再佈第二條：模式留著嗎
run keep "start 96 106; key ctrl+alt+w; glide 96 106 104 110; dclick 104 110; key Escape; key Escape; start 96 104; glide 96 104 103 109; frame keep-mid; dclick 103 109; key Escape"

board rules obst
# Walk around 繞 P1（rec-pcb57 wpad 的軌跡）：弧 45、90、弧 90
run warc "start 92.5 93; key ctrl+shift+w; glide 92.5 93 106 93; frame warc-mid; click 106 93; key Escape; key Escape"
run w90 "start 92.5 93; key ctrl+alt+w; glide 92.5 93 106 93; frame w90-mid; click 106 93; key Escape; key Escape"
run warc90 "start 92.5 93; key alt+w; glide 92.5 93 106 93; frame warc90-mid; click 106 93; key Escape; key Escape"
echo finished
