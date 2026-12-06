#!/bin/sh
# KiCad 10.0.8 的內建色彩主題：在偏好設定的 Colors 頁選「New Theme...」讓 KiCad 自己把目前（內建）主題寫成 JSON
# （~/.config/kicad/10.0/colors/<名稱>.json），取得完整的鍵名與預設色（D12A-61）。
# 執行方式同 rec-grids.sh，腳本換成 /t/rec-theme.sh；輸出的 JSON 在 /out/theme-*.json。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 1
xdotool mousemove 1300 820 click 1; sleep 0.5
xdotool key ctrl+comma; sleep 4
w=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1380 860; sleep 3
eval "$(xdotool getwindowgeometry --shell "$w")"
# Colors 頁
xdotool mousemove $((X + 98)) $((Y + 202)) click 1; sleep 3
# 開下拉選單
combo() { xdotool mousemove 399 47 click 1; sleep 1.5; python3 /t/popsel.py "$1"; sleep 2; }
newtheme() {
  # $1 新主題名稱；$2 先選的既有主題（空白＝直接用目前主題）
  if [ -n "$2" ]; then
    xdotool mousemove 399 47 click 1; sleep 1.5
    xdotool key Up; sleep 0.4; xdotool key Up; sleep 0.4; xdotool key Return; sleep 2
    import -window root /out/theme-sel-$1.png
  fi
  combo "New Theme..."
  import -window root /out/theme-dlg-$1.png
  xdotool type --delay 80 "$1"; sleep 0.5; xdotool key Return; sleep 2
  import -window root /out/theme-after-$1.png
}
# THEME=classic：先在下拉選單選 KiCad Classic（Up 兩次）再 New Theme...；預設從 KiCad Default 開始
if [ "${THEME:-default}" = classic ]; then newtheme tclassic "classic"; else newtheme tdefault ""; fi
xdotool mousemove 1320 857 click 1; sleep 3
ls -la $HOME/.config/kicad/10.0/colors/ 2>&1
cp $HOME/.config/kicad/10.0/colors/*.json /out/ 2>&1
