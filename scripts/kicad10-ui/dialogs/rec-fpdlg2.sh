#!/bin/sh
# KiCad 10.0.8 對話框隨選項變化的版面（D14-10，14-D）：Pad Properties 換形狀／類型／勾選項、Padstack 模式；
# 每個狀態讀出控制項樹並截圖到 /out/fpdlg-*。執行方式同 rec-fpdlg.sh（腳本換成 /t/rec-fpdlg2.sh）。
. /t/fpdlg-lib.sh
P='Pad Properties'
boot
if exp padshape; then
  dclick -4 0; dlg padvar-base && D tab "$P" General
  cur='Rounded rectangle'
  for sh in Circular Oval Rectangular Trapezoidal 'Chamfered rectangle' 'Chamfered with other corners rounded' 'Custom (circular base)' 'Custom (rectangular base)'; do
    D combo "$P" "$cur" "$sh" && cur=$sh
    snap "padvar-$(echo "$sh" | tr 'A-Z ()' 'a-z-' | tr -d ')(' | sed 's/-*$//')"
  done
  esc
fi
if exp padtype; then
  dclick -4 0; dlg padvar-t0 && D tab "$P" General
  cur=SMD
  for ty in 'Edge Connector' 'SMD Aperture' 'NPTH, Mechanical' 'Through-hole'; do
    D combo "$P" "$cur" "$ty" && cur=$ty
    snap "padvar-type-$(echo "$ty" | tr 'A-Z ,' 'a-z--' | tr -s '-')"
  done
  D check "$P" "Offset shape from hole" on; snap padvar-offset
  D check "$P" "Specify pad to die length" on; D check "$P" "Specify pad to die delay" on; snap padvar-die
  esc
fi
if exp padstack; then
  dclick 4 2; dlg padvar-s0 && D tab "$P" General
  D combo "$P" Normal "Front/Inner/Back"; snap padvar-fib
  D combo "$P" "Front/Inner/Back" Custom; snap padvar-custom
  esc
fi
# 圖形對話框的每個分頁（幾何輸入方式）與下拉選項
if exp shapetabs; then
  click 0 -4; key e; dlg shp-line && tabs shp-line; esc
  click -5 4; key e; dlg shp-rect && tabs shp-rect; esc
  click 1.5 0; key e; dlg shp-circle && tabs shp-circle; esc
  click -1 -3; key e; dlg shp-arc && tabs shp-arc; esc
  click 3 -3; key e; dlg shp-poly && { echo '# main' > /out/fpdlg-shp-poly-choices.txt; combos shp-poly; }; esc
  # 銅層上的線：Solder mask 可勾
  click 0 -4; key e; dlg shp-line-cu && { D combo "Segment Properties" "Layer:" F.Cu; snap shp-line-cu2; }; esc
fi
# 文字欄位（Reference）的對話框
if exp field; then dclick 0 -6; dlg field-ref; esc; fi
echo finished >&2
