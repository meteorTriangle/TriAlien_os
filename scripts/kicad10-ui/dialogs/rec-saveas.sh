#!/bin/sh
# KiCad 10.0.8 原理圖 File → Save As 的三個子圖選項（D12A-67）：Copy all subsheets／Copy internal subsheets only／Do not copy subsheets。
# 示範專案（/c/complex_hierarchy，唯讀掛載）有兩張子圖參考同一個 ampli_ht.kicad_sch；這裡把第一張改指到專案外的 ../ext/ampli_ht.kicad_sch，
# 第二張指到專案內的 local_sub.kicad_sch，再對每個選項另存到 /tmp/save-<選項>/ch.kicad_sch，把結果資料夾（檔案清單與 sheet 的 Sheetfile）寫到 /out/saveas-<選項>.txt。
# 執行：另掛 -v ~/kicad-corpus/demos/complex_hierarchy:/c:ro，腳本換成 /t/rec-saveas.sh。
set -u
. /t/common.sh
for opt in all internal none; do
  rm -rf /tmp/proj /tmp/ext /tmp/save-$opt; mkdir -p /tmp/proj /tmp/ext /tmp/save-$opt
  cp -r /c/complex_hierarchy.kicad_sch /c/complex_hierarchy.kicad_pro /c/sym-lib-table /c/fp-lib-table /c/complex_hierarchy.kicad_sym /tmp/proj/
  cp /c/ampli_ht.kicad_sch /tmp/ext/ampli_ht.kicad_sch
  cp /c/ampli_ht.kicad_sch /tmp/proj/local_sub.kicad_sch
  python3 - <<'PY'
p='/tmp/proj/complex_hierarchy.kicad_sch'
t=open(p).read()
a='(property "Sheetfile" "ampli_ht.kicad_sch"'
i=t.index(a); t=t[:i]+'(property "Sheetfile" "../ext/ampli_ht.kicad_sch"'+t[i+len(a):]
j=t.index(a); t=t[:j]+'(property "Sheetfile" "local_sub.kicad_sch"'+t[j+len(a):]
open(p,'w').write(t)
PY
  eeschema /tmp/proj/complex_hierarchy.kicad_sch >/dev/null 2>&1 &
  PID=$!
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
  sleep 6; setup_wizard; sleep 1
  w=$(xdotool search --name " — Schematic Editor" | head -1)
  xdotool windowmove "$w" 0 0 windowsize "$w" 1400 900; sleep 2
  xdotool windowactivate --sync "$w"; sleep 1
  $M open " — Schematic Editor" "File/Save As…" || $M open " — Schematic Editor" "File/Save As..."; sleep 4
  T="$($M list 2>/dev/null | sed -n 's/^[a-z ]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v '^$' | head -1)"
  $M tree "$T" /out/saveas-$opt-dlg.txt >/dev/null 2>&1
  hdr=$(head -1 /out/saveas-$opt-dlg.txt); X=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\1/p'); Y=$(echo "$hdr" | sed -n 's/.*@\([0-9-]*\),\([0-9-]*\)$/\2/p')
  # 子圖選項的下拉選單在對話框內 @303,756；預設選「internal」（第二項）
  xdotool mousemove $((X + 303 + 100)) $((Y + 756 + 17)) click 1; sleep 1
  # 下拉選單的順序（實測）：Do not copy subsheets、Copy internal subsheets only（預設）、Copy all subsheets；方向鍵選
case $opt in all) xdotool key Down Return ;; internal) xdotool key Return ;; none) xdotool key Up Return ;; esac
  sleep 1
  import -window root /out/saveas-$opt-dlg.png
  # 在 Name 欄打完整路徑（點到欄位；直接打 / 會開 GTK 的搜尋）
  xdotool mousemove $((X + 536)) $((Y + 46)) click 1; sleep 0.5
  xdotool key ctrl+a; xdotool type --delay 40 "/tmp/save-$opt/ch.kicad_sch"; sleep 0.5; xdotool key Return; sleep 6
  import -window root /out/saveas-$opt-after.png
  { echo "== $opt"; (cd /tmp/save-$opt && find . -type f | sort); echo "-- Sheetfile:"; grep -h '"Sheetfile"' /tmp/save-$opt/ch.kicad_sch; echo "-- new project: $(ls /tmp/save-$opt/*.kicad_pro 2>/dev/null)"; } > /out/saveas-$opt.txt 2>&1
  kill -9 $PID 2>/dev/null; sleep 2
done
