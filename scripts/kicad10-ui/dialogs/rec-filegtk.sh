#!/bin/sh
# KiCad 10.0.8（GTK 檔案選擇器）的 Recent 位置與搜尋（Trash 在容器內不能用）（D12A-67）：事先在 HOME 放一份 recently-used.xbel（兩個檔案）與垃圾桶裡的一個檔案，
# 開 File → Open，點 Recent，再按 Ctrl+F 搜尋 `sp`，每一步讀出控制項樹到 /out/gtk-*.txt 並截圖。執行方式同 rec-file.sh，腳本換成 /t/rec-filegtk.sh。
. /t/common.sh
cp -r /rec/properties/demo /tmp/sp
mkdir -p /tmp/sp/libs && cp /tmp/sp/*.kicad_sym /tmp/sp/libs/ 2>/dev/null
now=2026-12-05T10:00:00Z
mkdir -p "$HOME/.local/share/Trash/files" "$HOME/.local/share/Trash/info"
echo hello > "$HOME/.local/share/Trash/files/old-notes.txt"
printf '[Trash Info]\nPath=%s/old-notes.txt\nDeletionDate=2026-12-04T09:00:00\n' "$HOME" > "$HOME/.local/share/Trash/info/old-notes.txt.trashinfo"
bm() { printf '  <bookmark href="file://%s" added="%s" modified="%s" visited="%s">\n    <info><metadata owner="http://freedesktop.org"><mime:mime-type type="text/plain"/><bookmark:applications><bookmark:application name="eeschema" exec="eeschema" modified="%s" count="1"/></bookmark:applications></metadata></info>\n  </bookmark>\n' "$1" "$now" "$now" "$now" "$now"; }
{ echo '<?xml version="1.0" encoding="UTF-8"?>'; echo '<xbel version="1.0" xmlns:bookmark="http://www.freedesktop.org/standards/desktop-bookmarks" xmlns:mime="http://www.freedesktop.org/standards/shared-mime-info">'; bm /tmp/sp/sp.kicad_sch; bm /tmp/sp/demo.kicad_sym; echo '</xbel>'; } > "$HOME/.local/share/recently-used.xbel"
eeschema /tmp/sp/sp.kicad_sch >/dev/null 2>&1 &
for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 5; setup_wizard; sleep 1
w=$(xdotool search --name " — Schematic Editor" | head -1)
xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
xdotool windowactivate --sync "$w"; sleep 1
esc() { xdotool key Escape; sleep 1.5; }
# GTK 檔案對話框的角色是 `file chooser`（有空格），common.sh 的 grab_dialog 比對不到，這裡重新定義
dlg() { T="$($M list 2>/dev/null | sed -n 's/^[a-z ]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v -- ' — Symbol Editor$' | grep -v '^$' | head -1)"; }
grab_dialog() {
  T=''
  for _ in $(seq 30); do dlg; [ -n "$T" ] && break; sleep 0.5; done
  sleep 1.5
  if [ -z "$T" ]; then echo "$1: no dialog" >&2; import -window root "/out/$1.png"; return 1; fi
  echo "$1: $T" >&2
  $M tree "$T" "/out/$1.txt" >/dev/null 2>&1
  import -window root "/out/$1.png"
}
$M open " — Schematic Editor" "File/Open..."; sleep 3
grab_dialog gtk-open
hdr=$(head -1 /out/gtk-open.txt); X=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\1/p'); Y=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\2/p')
# 位置清單的項目：Recent（y=24）、Home（62）、Desktop（100）、Trash（138）、專案（176）
place() { xdotool mousemove $((X + 80)) $((Y + $1 + 18)) click 1; sleep 2; }
place 24; grab_dialog gtk-recent
# Trash：容器沒有 gvfs，GTK 只會跳出 The folder contents could not be displayed（Operation not supported），錄不到內容，不點
place 176
xdotool key ctrl+f; sleep 1; xdotool type --delay 80 "sp"; sleep 3; grab_dialog gtk-search
xdotool key Return; sleep 2; grab_dialog gtk-search-enter
xdotool key ctrl+f; sleep 1; xdotool type --delay 80 "demo"; sleep 3; grab_dialog gtk-search-demo
