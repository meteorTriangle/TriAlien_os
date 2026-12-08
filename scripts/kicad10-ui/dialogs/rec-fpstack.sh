#!/bin/sh
# KiCad 10.0.8 的 padstack 模式與自訂焊盤（14-E）：Pad Properties 的 Padstack mode（Normal／Front/Inner/Back／Custom）
# 與 Edit layer 的選項、各層形狀寫進檔案的格式；Edit Pad as Graphic Shapes（Ctrl+E）拆開自訂焊盤再 Finish Pad Edit 的結果。
# 執行方式同 rec-fppad.sh（腳本換成 /t/rec-fpstack.sh）。
. /t/fpedit-lib.sh
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (pad "3" smd custom (at 0 -2) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste")
   (options (clearance outline) (anchor rect))
   (primitives
    (gr_poly (pts (xy 0.5 -0.5) (xy 1.5 0) (xy 0.5 0.5)) (width 0) (fill yes))
    (gr_circle (center -0.5 0) (end -0.1 0) (width 0) (fill yes))
   ))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
 )
FP
P='Pad Properties'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
pad2() { padopen 4 2 && D tab "$P" General; }
ok() { D button "$P" OK; sleep 1.5; }
cmb() { python3 /t/combos.py "$P" 2>&1 | grep COMBO | sed 's/^COMBO //' >> "/out/fpedit-$1-choices.txt"; }
dshot() { import -window root "/out/fpedit-$1.png"; $M tree "$P" "/out/fpedit-$1-tree.txt" >/dev/null 2>&1; }

# Front/Inner/Back：先讀出 Edit layer 的選項，內層改矩形 1.2、背面改圓角矩形
run st-fib 'pad2; D combo "$P" Normal "Front/Inner/Back"; sleep 1; cmb st-fib; dshot st-fib-1; D combo "$P" F.Cu "Inner Layers"; sleep 1; dshot st-fib-2; D combo "$P" Circular Rectangular; sleep 1; D text "$P" "Pad size X:" 1.2; D combo "$P" "Inner Layers" B.Cu; sleep 1; D combo "$P" Circular "Rounded rectangle"; sleep 1; dshot st-fib-3; ok'
# 只切模式不改形狀
run st-fib0 'pad2; D combo "$P" Normal "Front/Inner/Back"; sleep 1; ok'
# Custom：每層各自；B.Cu 直徑 2
run st-cust 'pad2; D combo "$P" Normal Custom; sleep 1; cmb st-cust; dshot st-cust-1; D combo "$P" F.Cu B.Cu; sleep 1; D text "$P" "Diameter:" 2; ok'
run st-cust0 'pad2; D combo "$P" Normal Custom; sleep 1; ok'
# Edit Pad as Graphic Shapes：選 pad 3 按 Ctrl+E 拆開（截圖），再 Ctrl+E 合回
run st-explode 'click 0 -2; key ctrl+e; sleep 1; shot st-explode-1; key Escape; key ctrl+e; sleep 1'
# 拆開後就存檔（看拆開狀態寫進檔案的樣子）
run st-explode-save 'click 0 -2; key ctrl+e; sleep 1'
echo finished >&2
