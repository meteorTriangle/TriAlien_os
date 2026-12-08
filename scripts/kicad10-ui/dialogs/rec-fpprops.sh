#!/bin/sh
# KiCad 10.0.8 封裝編輯器 Footprint Properties 的寫入格式（D14-10，14-D）：Component type 與各旗標寫進 (attr …) 的順序、
# Clearance Overrides（間隙、防焊、錫膏、允許防焊橋、免 courtyard）、Pad Connections（zone_connect、jumpers）、
# Metadata（名稱、描述、關鍵字）、新增欄位的預設值、名稱空白時的錯誤。
# 執行方式同 rec-fppad.sh（腳本換成 /t/rec-fpprops.sh）。
. /t/fpedit-lib.sh
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (descr "old descr")
  (tags "old tags")
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
 )
FP
F='Footprint Properties'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
fp() { $M open "Footprint Editor" "File/Footprint Properties..." >/dev/null 2>&1 & sleep 1.5; waitdlg "$F" && D tab "$F" General; }
ok() { D button "$F" OK; sleep 1.5; }
# 錯誤：列出所有視窗、把最上層的對話框內容存下來
errdump() { sleep 1.5; $M list > "/out/fpedit-$1-windows.txt" 2>&1; w=$($M list 2>/dev/null | grep -v "$F\|Footprint Editor\|PCB Editor" | sed 's/.*| //' | head -1); [ -n "$w" ] && { $M tree "$w" "/out/fpedit-$1-errors.txt"; xdotool key Return; sleep 1; }; D button "$F" Cancel; sleep 1; }

run fpp-attr 'fp; D combo "$F" Unspecified SMD; for c in "Not in schematic" "Exclude from position files" "Exclude from bill of materials" "Do not populate"; do D check "$F" "$c" on; done; D tab "$F" "Clearance Overrides"; D check "$F" "Allow bridged solder mask apertures between pads" on; D check "$F" "Exempt from courtyard requirement" on; ok'
run fpp-attr-th 'fp; D combo "$F" Unspecified "Through hole"; D check "$F" "Exclude from bill of materials" on; D tab "$F" "Clearance Overrides"; D check "$F" "Exempt from courtyard requirement" on; ok'
run fpp-clr 'fp; D tab "$F" "Clearance Overrides"; D text "$F" "Pad clearance:" 0.1; D text "$F" "Solder mask expansion:" 0.05; D text "$F" "Solder paste clearance:" -0.02; ok'
run fpp-paste-pct 'fp; D tab "$F" "Clearance Overrides"; D text "$F" "Solder paste clearance:" -5%; ok'
run fpp-paste-both 'fp; D tab "$F" "Clearance Overrides"; D text "$F" "Solder paste clearance:" "-0.01mm - 5%"; ok'
run fpp-zc-solid 'fp; D tab "$F" "Pad Connections"; D combo "$F" "Use zone setting" Solid; ok'
run fpp-zc-th 'fp; D tab "$F" "Pad Connections"; D combo "$F" "Use zone setting" "Thermal relief"; ok'
run fpp-zc-none 'fp; D tab "$F" "Pad Connections"; D combo "$F" "Use zone setting" None; ok'
run fpp-jump 'fp; D tab "$F" "Pad Connections"; D check "$F" "All pads with duplicate numbers are jumpers" on; ok'
run fpp-meta 'fp; D text "$F" "Description:" "new descr"; D text "$F" "Keywords:" "kw1 kw2"; ok'
run fpp-meta-empty 'fp; D text "$F" "Description:" ""; D text "$F" "Keywords:" ""; ok'
run fpp-name 'fp; D text "$F" "Footprint name:" "T2"; ok'
run fpp-name-err 'fp; D text "$F" "Footprint name:" ""; D button "$F" OK; errdump fpp-name-err'
# 新增欄位：按 Fields 表下方的 + （對話框內 35,475），不改內容直接 OK
run fpp-addfield 'fp; D at "$F" 35 475; sleep 1; import -window root /out/fpedit-fpp-addfield-1.png; ok'
echo finished >&2
