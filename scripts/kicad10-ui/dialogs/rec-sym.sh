#!/bin/sh
# KiCad 10.0.8 符號編輯器的對話框（D12A-44）：示範符號庫 properties/demo 的每個符號只有一個物件（腳位、矩形、圓、弧、
# 多邊形、文字、文字框、欄位）放在畫布中央；選取後按 E，讀出對話框的控制項樹到 /out/<名稱>.txt（pin、rect…）並截圖。另錄沒有選取時
# 的 E、File → Symbol Properties（各分頁）、放置腳位與文字時的對話框、函式庫樹的右鍵選單（tree-*.md）、Pin Properties 的下拉選單選項（標準輸出，抄到 choices.txt）。
# 控制項樹複製到 web/packages/kicad-ui/kicad10/dialogs/symbol-editor/。執行方式同 rec-sch.sh，腳本換成 /t/rec-sym.sh：
#   mkdir -p /tmp/kdlg && docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
#     -v "$PWD/scripts/kicad10-ui:/rec:ro" -v "$PWD/scripts/kicad10-ui/dialogs:/t:ro" -v /tmp/kdlg:/out \
#     --entrypoint sh webos-kicad-ui:10.0.8 /t/rec-sym.sh
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
$M open " — Schematic Editor" "Tools/Symbol Editor"
for _ in $(seq 60); do $M list 2>/dev/null | grep -q -- " — Symbol Editor" && break; sleep 1; done
sleep 8
w=$(xdotool search --name " — Symbol Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 2
# 在函式庫樹的篩選框輸入名稱並開啟該符號
load() {
  xdotool mousemove 150 117 click 1; sleep 0.5
  xdotool key ctrl+a; xdotool type --delay 60 "$1"; sleep 2
  xdotool key Down; sleep 0.5; xdotool key Down; sleep 0.5; xdotool key Return; sleep 3
}
blank() { xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 0.5; }
center() { blank; xdotool mousemove 855 474 click 1; sleep 1.5; }
close_dialog() { xdotool key Escape; sleep 1.5; }
# 圓、弧的中央沒有線，欄位不在中央：點線上的位置（KiCad 開啟符號時 Zoom to Fit，位置依截圖量得；全選會連隱藏欄位
# 一起選到）。文字框的中央同時點到 Reference，KiCad 跳出選擇選單（1 Field、2 Text box），按 2。
pick() { blank; xdotool mousemove "$1" "$2" click 1; sleep 1.5; }
for s in XPIN XRECT XCIRCLE XARC XPOLY XTEXT XBOX XFIELD; do
  load $s
  case $s in
    XCIRCLE) pick 855 222 ;;
    XARC) pick 855 310 ;;
    XFIELD) pick 763 450 ;;
    XBOX) center; xdotool key 2; sleep 1 ;;
    *) center ;;
  esac
  xdotool key e; sleep 2.5
  grab_dialog "$(echo "$s" | tr A-Z a-z | sed "s/^x//")" && close_dialog
done
# 函式庫樹的右鍵選單：符號列、庫列（KiCad 的符號操作在這裡，不在 Library Symbol Properties）
load XPIN
xdotool mousemove 80 198 click 3; sleep 1.5
$M popup "Symbol Editor" /out/tree-symbol.md '在符號編輯器左側的函式庫樹中，對符號列（demo:XPIN，已開啟）按右鍵時的選單。'
xdotool key Escape; sleep 0.5
xdotool mousemove 42 173 click 3; sleep 1.5
$M popup "Symbol Editor" /out/tree-library.md '在符號編輯器左側的函式庫樹中，對函式庫列（demo）按右鍵時的選單。'
xdotool key Escape; sleep 0.5
sed -i 's|`scripts/kicad10-ui/record.sh`|`scripts/kicad10-ui/dialogs/rec-sym.sh`|' /out/tree-symbol.md /out/tree-library.md
# 沒有選取時按 E
load XPIN; blank
xdotool key e; sleep 2.5
grab_dialog none && close_dialog
# File → Symbol Properties：每個分頁點一次再讀
$M open " — Symbol Editor" "File/Symbol Properties..."; sleep 2.5
grab_dialog props
T="$(sed -n "1s/^# [a-z ]* '\(.*\)' .*/\1/p" /out/props.txt)"
i=0
$M tree "$T" | grep "page tab '" | grep -v hidden | while read -r line; do
  i=$((i + 1))
  name=$(echo "$line" | sed -n "s/.*page tab '\([^']*\)'.*/\1/p")
  pos=$(echo "$line" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\) \([0-9]*\)x\([0-9]*\).*/\1 \2 \3 \4/p')
  hdr=$($M tree "$T" | head -1); fx=$(echo "$hdr" | sed -n 's/.*@\([0-9]*\),\([0-9]*\)$/\1/p'); fy=$(echo "$hdr" | sed -n 's/.*@\([0-9]*\),\([0-9]*\)$/\2/p')
  set -- $pos; xdotool mousemove $((fx + $1 + $3 / 2)) $((fy + $2 + $4 / 2)) click 1; sleep 1.5
  $M tree "$T" "/out/props-tab$i.txt" >/dev/null 2>&1
  import -window root "/out/props-tab$i.png"
  echo "tab $i: $name" >&2
done
python3 /t/combos.py "$T" 2>&1 | grep COMBO
close_dialog
# Pin Properties 的下拉選單
load XPIN; center
xdotool key e; sleep 2.5
python3 /t/combos.py "Pin Properties" 2>&1 | grep COMBO
close_dialog
# 放置腳位、文字：工具啟用後點一下
blank; xdotool key p; sleep 1; xdotool mousemove 700 300 click 1; sleep 2.5
grab_dialog place-pin && close_dialog
xdotool key Escape; sleep 0.5
blank; $M open " — Symbol Editor" "Place/Draw Text"; sleep 1; xdotool mousemove 700 300 click 1; sleep 2.5
grab_dialog place-text && close_dialog
# 圖形的下拉選單
load XRECT; center; xdotool key e; sleep 2.5
T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v -- ' — Symbol Editor$' | grep -v '^$' | head -1)
python3 /t/combos.py "$T" 2>&1 | grep COMBO
close_dialog
load XTEXT; center; xdotool key e; sleep 2.5
python3 /t/combos.py "Text Properties" 2>&1 | grep COMBO
close_dialog
