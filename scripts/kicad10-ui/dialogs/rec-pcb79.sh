#!/bin/sh
# KiCad 10.0.8：調校設定檔（File › Board Setup › Design Rules › Tuning Profiles）與時域調校（16-M1）。routedemo `rules tune`
# （rec-pcb76 的板子）。cap <名稱>：讀出 Board Setup 的元件樹並截圖；savepro：存檔並複製 .kicad_pcb／.kicad_pro。
# 執行方式：sh runrec.sh rec-pcb79.sh ["名稱 …"]
P=pcb79
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
cap() { $M tree "Board Setup" "/out/$P-$1.txt" >/dev/null 2>&1; DLGTXT="/out/$P-$1.txt"; shot "$1"; }
refresh() { $M tree "Board Setup" /tmp/dlg.txt >/dev/null 2>&1; DLGTXT=/tmp/dlg.txt; }
# 頁面上第 N 個 24×24 的圖示按鈕（+、垃圾桶；樹狀圖裡是沒有名字的 panel），座標相對於對話框（rec-pcb21）
small() { sed -n 's/^ *panel @\([0-9]*\),\([0-9]*\) 24x24$/\1 \2/p' /tmp/dlg.txt | sed -n "${1}p"; }
smallclick() { refresh; set -- $(small "$1"); [ -n "${1:-}" ] || { echo "沒有第 N 個小按鈕" >&2; return 1; }; dlgclick $(($1 + 12)) $(($2 + 12)); }
ty() { xdotool type --delay 60 "$1"; sleep 0.6; }
savepro() { nodialogs "$1"; xdotool key ctrl+s; sleep 3; setup_wizard; for f in "/tmp/cu/$1/closeup.kicad_pcb" "/tmp/cu/$1/closeup.kicad_pro"; do cp "$f" "/out/$P-$1.${f##*.}"; done; }

board rules tune
# Tuning Profiles 頁：空的；按 + 加一個設定檔（欄位），Net Classes 頁（Tuning Profile 欄），OK 存檔
run tpadd "menu 'File/Board Setup...'; dlg tpadd-open; dlgclick 100 347; cap tpadd-page; dlgclick 243 536; cap tpadd-new; dlgclick 100 368; cap tpadd-nc; dlgclick 100 347; cap tpadd-back; press 'Board Setup' OK; savepro tpadd"
# 新增設定檔 FAST：名稱；Track Propagation 加一列（預設 F.Cu／<None>／B.Cu／0 mm／0 ps/cm），點 Track Width 格輸入 0.2、Tab、
# Unit Delay 輸入 70；Via 的全域延遲 10；Via 覆寫加一列、Delay 5；Net Classes 頁。（Enter 會按下 OK，不要用）
run tp1 "menu 'File/Board Setup...'; dlg tp1-open; dlgclick 100 347; smallclick 1; ty FAST; cap tp1-name
  smallclick 1; dlgclick 671 214; cap tp1-sel; ty 0.2; cap tp1-ed; xdotool key Tab; sleep 0.6; cap tp1-w; ty 70; xdotool key Tab; sleep 0.6; cap tp1-d
  $M settext 'Board Setup' 'Global unit delay:' 10 >&2; sleep 0.5; smallclick 3; cap tp1-via; dlgclick 800 447; ty 5; xdotool key Tab; sleep 0.6; cap tp1-vd
  refresh; dlgclick 100 368; cap tp1-nc; press 'Board Setup' OK; savepro tp1"
# 目標阻抗 50 再加一列（會不會自動算線寬／延遲）；雙擊 Signal Layer 格（層的選單）；Type 的選項、改 Differential
run tp2 "menu 'File/Board Setup...'; dlg tp2-open; dlgclick 100 347; smallclick 1; ty IMP
  $M settext 'Board Setup' 'Target impedance:' 50 >&2; sleep 0.5; smallclick 1; cap tp2-row
  dlgclick 290 214; dlgclick 290 214; cap tp2-layer; xdotool key Tab; sleep 0.6; cap tp2-layer2
  $M choose 'Board Setup' 'Type:' 'Differential' >&2; sleep 1; cap tp2-diff; smallclick 1; cap tp2-diffrow; press 'Board Setup' OK; savepro tp2"
echo finished
