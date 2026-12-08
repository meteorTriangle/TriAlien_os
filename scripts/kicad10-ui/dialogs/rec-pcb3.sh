#!/bin/sh
# KiCad 10.0.8 PCB 編輯器的近照（15-B）：pcbdemo.py 的小電路板（通孔／盲孔／微孔、直線與弧形走線、旋轉的封裝、
# 背面的封裝、B.Cu 覆銅、飛線）。開啟後 Home（Zoom to Fit）截圖 close-fit；按 B 填充覆銅 close-fill；
# PgDn 換到 B.Cu 為作用層 close-bcu；Ctrl+H 高對比 close-hc；再存檔，把 KiCad 寫回的檔案（含填充多邊形）存到 /out/closeup-saved.kicad_pcb。
# 每張截圖另存狀態列文字（Z、座標）到 close-<名稱>.txt 的控制項樹。執行方式：sh runrec.sh rec-pcb3.sh
. /t/common.sh
python3 /rec/pcbdemo.py /tmp/cu
cp /tmp/cu/closeup.kicad_pcb /out/closeup.kicad_pcb
pcbnew /tmp/cu/closeup.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
$M list > /out/close-windows.txt 2>&1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
snap() {
  import -window root "/out/close-$1.png"
  $M tree " — PCB Editor" "/out/close-$1.txt" >/dev/null 2>&1 || true
}
xdotool key Home; sleep 3
snap fit
xdotool key b; sleep 4
snap fill
xdotool key Next; sleep 2
snap bcu
xdotool key Prior; sleep 2
xdotool key ctrl+h; sleep 2
snap hc
xdotool key ctrl+h; sleep 1
xdotool key ctrl+s; sleep 4
$M list >> /out/close-windows.txt 2>&1
cp /tmp/cu/closeup.kicad_pcb /out/closeup-saved.kicad_pcb
pkill -9 pcbnew; sleep 2
ls -la /out/close-* /out/closeup* >&2
