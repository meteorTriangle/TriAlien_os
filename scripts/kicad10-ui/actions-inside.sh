#!/bin/sh
# 在輔助映像內執行（由 actions.sh 呼叫）。$1＝事先放入的 user.hotkeys，$2＝輸出檔（actions-dump.py 的格式）。
set -eu
SEED=$1
OUT=$2
M="python3 $(dirname "$0")/menus.py"
export HOME=/tmp/khome DISPLAY=:99 GTK_MODULES=gail:atk-bridge NO_AT_BRIDGE=0
mkdir -p "$HOME/.config/kicad/10.0"
cp "$SEED" "$HOME/.config/kicad/10.0/user.hotkeys"
Xvfb :99 -screen 0 1400x900x24 >/dev/null 2>&1 &
sleep 1
eval "$(dbus-launch --sh-syntax)"
/usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 &
sleep 2
openbox >/dev/null 2>&1 &
sleep 1
# 第一次啟動的設定精靈（同 inside.sh）
setup_wizard() {
  for _ in $(seq 8); do
    w=$(xdotool search --name "KiCad Setup" 2>/dev/null | head -1) || true
    [ -z "$w" ] && return 0
    eval "$(xdotool getwindowgeometry --shell "$w")"
    xdotool mousemove $((X + 529)) $((Y + 423)) click 1
    sleep 2
  done
}
eeschema >/dev/null 2>&1 &
ok=
for _ in $(seq 60); do
  setup_wizard
  if $M list 2>/dev/null | grep -q -- "Schematic Editor"; then sleep 3; setup_wizard; ok=1; break; fi
  sleep 1
done
[ -n "$ok" ] || { echo "無法啟動 eeschema" >&2; exit 1; }
$M open "Schematic Editor" "Preferences/Preferences"
for _ in $(seq 30); do $M list 2>/dev/null | grep -q '| Preferences$' && break; sleep 1; done
sleep 3
w=$(xdotool search --name '^Preferences$' | head -1)
xdotool windowmove "$w" 0 0
sleep 1
# 左側頁面樹的「Hotkeys」（第 4 項；頁面樹不在 AT-SPI 中，見 README）
xdotool mousemove 60 95 click 1
sleep 4
python3 "$(dirname "$0")/actions-dump.py" "$OUT"
# 清單第一個指令的右鍵選單（$2 同資料夾的 hotkeys-context.md）
xdotool mousemove 330 117 click 3
sleep 2
$M popup "Preferences" "$(dirname "$OUT")/hotkeys-context.md"
