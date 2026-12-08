#!/bin/sh
# KiCad 10.0.8 Footprint Properties › 3D Models（14-F）：改 Scale／Rotation／Offset／Opacity／Show、刪除、新增一列後
# 寫進 (model …) 的格式；選到模型時的 Preview 截圖；3D Viewer（Alt+3）視窗的控制項樹與截圖。
# 模型檔用語料庫的 /corpus/3d（唯讀掛載）。執行方式同 rec-fppad.sh（腳本換成 /t/rec-fp3d.sh）。
. /t/fpedit-lib.sh
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 2 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (attr smd)
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (fp_rect (start -1.48 -0.73) (end 1.48 0.73) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))
  (model "/corpus/3d/R_0603.step" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))
  (model "/corpus/3d/missing.step" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))
 )
FP
F='Footprint Properties'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
# 開 3D Models 分頁並點第一列（模型清單第一列在對話框內約 (200, 108)）
m3d() { $M open "Footprint Editor" "File/Footprint Properties..." >/dev/null 2>&1 & sleep 1.5; waitdlg "$F" && D tab "$F" "3D Models"; sleep 2; D at "$F" 200 108; sleep 3; }
ok() { D button "$F" OK; sleep 2; }
snap() { import -window root "/out/fpedit-$1.png"; $M tree "$F" "/out/fpedit-$1-tree.txt" >/dev/null 2>&1; }

run m-view 'm3d; snap m-view-1; D at "$F" 200 140; sleep 3; snap m-view-2; D button "$F" Cancel; sleep 1'
# 選了模型後 3D 預覽載入時 AT-SPI 會暫時拿不到視窗清單（「現有：[]」），所以這四項改用螢幕座標點欄位、打字、按 OK
# （座標取自 fpedit-m-rot-1.png：對話框置中，Scale/Rotation/Offset 的 X 欄在 x=372，OK 在 1063,822、Cancel 在 972,822）。
fld() { xdotool mousemove "$1" "$2" click 1; sleep 0.3; xdotool key ctrl+a; xdotool type --delay 50 "$3"; xdotool key Tab; sleep 0.7; }
okx() { xdotool mousemove 1063 822 click 1; sleep 2; }
run m-scale 'm3d; sleep 3; fld 372 339 2; snap m-scale-1; okx'
run m-rot 'm3d; sleep 3; fld 372 478 90; snap m-rot-1; okx'
# 改 Z 後重開對話框：看檔案裡的 rotate 在對話框顯示成什麼（正負號）
run m-rotz 'm3d; sleep 3; fld 372 550 90; okx; m3d; sleep 3; snap m-rotz-2; xdotool mousemove 972 822 click 1; sleep 1'
run m-off 'm3d; sleep 3; fld 372 613 0.5; fld 372 648 -0.25; fld 372 685 0.1; snap m-off-1; okx'
# − ＋ 按鈕的步距：Scale X、Rotation X、Offset X 的 ＋（spin button 右半，對話框座標）各按一次
run m-spin 'm3d; D at "$F" 199 225; sleep 0.5; D at "$F" 199 364; sleep 0.5; D at "$F" 199 499; sleep 1; snap m-spin-1; ok'
run m-opac 'm3d; D at "$F" 200 634; for i in 1 2 3 4 5; do xdotool key Left; sleep 0.2; done; sleep 1; snap m-opac-1; ok'
# Show 勾選框在第一列右邊（約 (1060-280, 108)）
run m-hide 'm3d; D at "$F" 780 108; sleep 1; snap m-hide-1; ok'
run m-del 'm3d; D at "$F" 102 156; sleep 1; ok'
run m-add 'm3d; D at "$F" 29 156; sleep 1.5; snap m-add-1; xdotool type --delay 40 "/corpus/3d/SOIC-8.step"; xdotool key Return; sleep 2; snap m-add-2; ok'
# 3D Viewer
run m-3dv 'key alt+3; sleep 12; w=$($M list 2>/dev/null | sed -n "s/^[a-z]* | //p" | grep "3D Viewer" | head -1); echo "3dv: $w" >&2; $M tree "$w" /out/fpedit-m-3dv-tree.txt >/dev/null 2>&1; $M dump "$w" /out/fpedit-m-3dv-menus.txt >/dev/null 2>&1; import -window root /out/fpedit-m-3dv-1.png; xdotool key ctrl+w; sleep 2'
echo finished >&2
