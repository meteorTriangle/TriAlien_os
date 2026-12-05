#!/bin/sh
# KiCad 10.0.8 的檔案對話框（VFS 檔案對話框的依據）：原理圖 File → Open、Save As，符號編輯器 File → New Library、
# Add Library、Save Library As。示範專案 properties/demo 複製到 /tmp/sp，對話框開在該資料夾。控制項樹寫到 /out/<名稱>.txt
# 並截圖（檔案類型下拉選單的選項在控制項樹中，GTK 的下拉選單不用 combos.py 點開）。複製到 web/packages/kicad-ui/kicad10/dialogs/file/。
# 執行方式同 rec-sch.sh，腳本換成 /t/rec-file.sh。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
mkdir -p /tmp/sp/libs && cp /tmp/sp/*.kicad_sym /tmp/sp/libs/ 2>/dev/null
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 1
esc() { xdotool key Escape; sleep 1.5; }
# GTK 檔案對話框的角色是 `file chooser`（有空格），common.sh 的 grab_dialog 比對不到，這裡重新定義
dlg() { T="$($M list 2>/dev/null | sed -n 's/^[a-z ]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v -- ' — Symbol Editor$' | grep -v '^$' | head -1)"; }
grab_dialog() {
  T=''
  for _ in $(seq 30); do dlg; [ -n "$T" ] && break; sleep 0.5; done
  sleep 1.5
  if [ -z "$T" ]; then echo "$1: no dialog" >&2; import -window root "/out/$1.png"; return 1; fi
  echo "$1: $T" >&2
  $M tree "$T" "/out/$1.txt" >/dev/null 2>&1
  import -window root "/out/$1.png"
}
# 原理圖：Open（預設、Ctrl+L 打開位置欄）、Save As
$M open " — Schematic Editor" "File/Open..."; sleep 3
grab_dialog sch-open
xdotool key ctrl+l; sleep 1
grab_dialog sch-open-location
# 第一次 Esc 只關掉位置欄
esc; esc
$M open " — Schematic Editor" "File/Save As…"; sleep 3
grab_dialog sch-save-as
# 名稱是已存在的 sp.kicad_sch：按 Save 跳出覆寫確認（GTK 的 alert）
xdotool key Return; sleep 2.5
T="$($M list 2>/dev/null | sed -n 's/^alert | //p' | head -1)"
if [ -n "$T" ]; then $M tree "$T" /out/sch-overwrite.txt >/dev/null 2>&1; else $M list > /out/sch-overwrite.txt 2>&1; fi
import -window root /out/sch-overwrite.png
esc; esc
# 符號編輯器
$M open " — Schematic Editor" "Tools/Symbol Editor"
for _ in $(seq 60); do $M list 2>/dev/null | grep -q -- " — Symbol Editor" && break; sleep 1; done
sleep 8
w=$(xdotool search --name " — Symbol Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 2
# New Library、Add Library：檔案對話框下方多一組「加到全域／專案庫表」的選項
$M open " — Symbol Editor" "File/New Library…"; sleep 3
grab_dialog sym-new-lib
esc
$M open " — Symbol Editor" "File/Add Library…"; sleep 3
grab_dialog sym-add-lib
esc
# Save Library As：先在函式庫樹篩選出專案的 demo 庫並選取
xdotool mousemove 150 117 click 1; sleep 0.5; xdotool type --delay 60 demo; sleep 2
xdotool mousemove 42 173 click 1; sleep 1
$M open " — Symbol Editor" "File/Save Library As..."; sleep 3
grab_dialog sym-save-lib-as
esc
