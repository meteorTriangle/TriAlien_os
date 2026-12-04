#!/bin/sh
# 在輔助映像內執行（由 hotkeys.sh 呼叫）。$1＝事先放入的 user.hotkeys（可為空字串＝全新設定），$2＝輸出檔。
# 開啟原理圖編輯器 → Preferences → OK，KiCad 會把全部動作的快捷鍵（含事先放入的自訂值）寫回 user.hotkeys。
set -eu
SEED=$1
OUT=$2
M="python3 $(dirname "$0")/menus.py"
export HOME=/tmp/khome DISPLAY=:99 GTK_MODULES=gail:atk-bridge NO_AT_BRIDGE=0
mkdir -p "$HOME/.config/kicad/10.0"
[ -n "$SEED" ] && cp "$SEED" "$HOME/.config/kicad/10.0/user.hotkeys"
Xvfb :99 -screen 0 1600x1000x24 >/dev/null 2>&1 &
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
xdotool windowactivate --sync "$(xdotool search --name '^Preferences$' | head -1)"
xdotool key Return
for _ in $(seq 30); do $M list 2>/dev/null | grep -q '| Preferences$' || break; sleep 1; done
sleep 2
cp "$HOME/.config/kicad/10.0/user.hotkeys" "$OUT"
