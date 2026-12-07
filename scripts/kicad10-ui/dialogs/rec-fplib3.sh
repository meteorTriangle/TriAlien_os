#!/bin/sh
# KiCad 10.0.8 封裝編輯器的存檔流程（D14-8，14-C）：File › New Footprint 得到 Untitled，Save 跳出 Save Footprint As；
# 開啟、修改後 Save 的檔案差異；Save As 的預設值、非法字元與覆寫。每個實驗都用全新的編輯器（`fresh`），
# 避免上一步殘留的對話框影響。執行方式見 rec-fplib.sh（腳本換成 /t/rec-fplib3.sh）。
. /t/fplib-lib.sh
fresh() { pkill -f pcbnew >/dev/null 2>&1; sleep 3; open_fpedit; }
click() { xdotool mousemove "$1" "$2" click 1; sleep "${3:-1.5}"; }
# 在 Save Footprint As 對話框：Name 在 (725,313)、Filter 在 (700,586)、第一列在 (500,374)、OK (952,630)、Cancel (861,630)
saveas_fill() { # $1=名稱 $2=篩選
  click 725 313 0.5; xdotool key ctrl+a; xdotool type --delay 40 "$1"; sleep 0.5
  click 700 586 0.5; xdotool type --delay 40 "$2"; sleep 1.5
  click 500 374 0.8
}
inplace() { echo "--- $1" >&2; ls -la /tmp/fl/demo.pretty >&2; }

# 1. 選單與函式庫樹右鍵選單（先前的錄製檔遺失，重錄）
. /t/rec-fplib2.sh

# 2. New Footprint → Save As → demo
fresh
fm "File/New Footprint"; sleep 2; shot s2-new
$M list >&2
$M dump "Footprint Editor" /out/fplib-menu-untitled.md >/dev/null 2>&1
click 890 300 0.5
xdotool key ctrl+s; fp_dialog s2-saveas
saveas_fill NEWFP demo; shot s2-picked
click 952 630 3; shot s2-saved
$M list >&2
inplace s2
cp /tmp/fl/demo.pretty/NEWFP.kicad_mod /out/fplib-newfp-saved.txt 2>/dev/null

# 3. 開啟 C_0603、全選旋轉（弄髒）、Ctrl+S 原地存檔
fresh; filter_demo
xdotool mousemove 80 198 click --repeat 2 --delay 120 1; sleep 4; shot s3-loaded
$M list >&2
xdotool mousemove 890 300 click 1; sleep 0.5; xdotool key ctrl+a; sleep 0.5; xdotool key r; sleep 1; shot s3-dirty
$M list >&2
xdotool key ctrl+s; sleep 3; shot s3-saved
$M list >&2
inplace s3
cp /tmp/fl/demo.pretty/C_0603_1608Metric.kicad_mod /out/fplib-c0603-rot-saved.txt

# 4. Save As：預設值，另存成 C_COPY
fresh; filter_demo
xdotool mousemove 80 198 click --repeat 2 --delay 120 1; sleep 4
fm "File/Save As"; fp_dialog s4-saveas
saveas_fill C_COPY demo; shot s4-picked
click 952 630 3; shot s4-saved
$M list >&2
inplace s4
cp /tmp/fl/demo.pretty/C_COPY.kicad_mod /out/fplib-c-copy-saved.txt 2>/dev/null

# 5. Save As 到已存在的名稱
fresh; filter_demo
xdotool mousemove 80 198 click --repeat 2 --delay 120 1; sleep 4
fm "File/Save As"; fp_dialog s5-saveas
saveas_fill R_0603_1608Metric demo
click 952 630 2; fp_dialog s5-overwrite

# 6. Save As 非法字元
fresh; filter_demo
xdotool mousemove 80 198 click --repeat 2 --delay 120 1; sleep 4
fm "File/Save As"; fp_dialog s6-saveas
saveas_fill 'a/b:c*d?' demo
click 952 630 2; fp_dialog s6-illegal
inplace s6
