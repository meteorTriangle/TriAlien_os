# 封裝編輯器對話框錄製的共用函式（rec-fpdlg2.sh 起用 `. /t/fpdlg-lib.sh` 載入，D14-10）：測試封裝、開啟、讀對話框、關閉。
. /t/fpedit-lib.sh
ONLY=${ONLY:-}
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd roundrect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (pad "2" thru_hole oval (at 4 2) (size 2 1.4) (drill oval 1.2 0.6) (layers "*.Cu" "*.Mask"))
  (pad "" np_thru_hole circle (at 0 3) (size 1.2 1.2) (drill 1.2) (layers "*.Cu" "*.Mask"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_rect (start -5 3) (end -2 5) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_circle (center 0 0) (end 1.5 0) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
  (fp_arc (start -2 -2) (mid -1 -3) (end 0 -2) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_poly (pts (xy 2 -3) (xy 4 -3) (xy 3 -1.5)) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_text user "HELLO" (at 2.5 4.5 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
 )
FP
# 開啟封裝編輯器（板上的封裝），不做任何事
boot() {
  mkdir -p /tmp/fp/d; { echo "$HEAD"; cat /tmp/T.fp; echo ')'; } > /tmp/fp/d/d.kicad_pcb; echo '{}' > /tmp/fp/d/d.kicad_pro
  pkill -9 pcbnew >/dev/null 2>&1; sleep 2
  pcbnew /tmp/fp/d/d.kicad_pcb >/dev/null 2>&1 &
  for _ in $(seq 60); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 5; setup_wizard; sleep 1
  pw=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$pw" 0 0 windowsize "$pw" 1400 900; sleep 2
  xdotool windowactivate --sync "$pw"; sleep 1
  xdotool mousemove 700 450 click 1; sleep 1
  xdotool key ctrl+a; sleep 1
  xdotool key ctrl+e; sleep 6
  fw=$(xdotool search --name " — Footprint Editor" | head -1)
  xdotool windowmove "$fw" 0 0 windowsize "$fw" 1400 900; sleep 3
  xdotool windowactivate --sync "$fw"; sleep 1
  xdotool mousemove 1100 700 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
}
dshot() { import -window root "/out/fpdlg-$1.png"; }
# 目前開著的對話框標題（AT-SPI 的視窗清單裡不是兩個編輯器的那一個；對話框不一定拿到焦點，所以不用作用中視窗判斷）
dlgtitle() { $M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -e ' — PCB Editor$' -e ' — Footprint Editor$' | head -1; }
# 等對話框出現；讀出控制項樹與截圖；回傳 1＝沒有對話框；標題存在 $T
dlg() {
  T=''
  for _ in $(seq 40); do T=$(dlgtitle); [ -n "$T" ] && break; sleep 0.5; done
  sleep 1.5
  if [ -z "$T" ]; then echo "$1: no dialog" >&2; dshot "$1"; return 1; fi
  echo "$1: $T" >&2
  $M tree "$T" "/out/fpdlg-$1.txt" >/dev/null 2>&1
  dshot "$1"
}
# 關掉所有對話框（Esc 送給對話框視窗；下拉選單的彈出層也會被 Esc 收掉）
closedlg() {
  for _ in 1 2 3 4 5 6; do
    t=$(dlgtitle); [ -z "$t" ] && break
    w=$(xdotool search --name "^$(printf '%s' "$t" | sed 's/[][\\.*^$]/\\&/g')\$" 2>/dev/null | head -1)
    [ -n "$w" ] && xdotool windowactivate "$w" 2>/dev/null; sleep 0.5; xdotool key Escape; sleep 1.2
  done
  fw=$(xdotool search --name " — Footprint Editor" | head -1); xdotool windowactivate --sync "$fw" 2>/dev/null; sleep 0.8
}
# 逐頁點選分頁並讀出（第一頁已由 dlg 讀過）；每頁的下拉選項寫到 /out/fpdlg-<名稱>-choices.txt
tabs() {
  python3 /t/dlgtabs.py "$T" > /tmp/tabs.txt 2>/dev/null; n=0
  while IFS="$(printf '\t')" read -r name x y; do
    n=$((n + 1)); echo "  tab $n: $name" >&2
    if [ $n -gt 1 ]; then xdotool mousemove "$x" "$y" click 1; sleep 1.5; $M tree "$T" "/out/fpdlg-$1-tab$n.txt" >/dev/null 2>&1; dshot "$1-tab$n"; fi
    echo "# tab $n: $name" >> "/out/fpdlg-$1-choices.txt"; combos "$1"
  done < /tmp/tabs.txt
}
combos() { python3 /t/combos.py "$T" 2>&1 | grep COMBO | sed 's/^COMBO //' >> "/out/fpdlg-$1-choices.txt"; }
esc() { closedlg; }
fm() { $M open "Footprint Editor" "$1" >/dev/null 2>&1 & sleep 1.5; }
exp() { if [ -n "$ONLY" ] && ! echo " $ONLY " | grep -q " $1 "; then return 1; fi; echo "== $1" >&2; return 0; }
D() { python3 /t/dlgdo.py "$@" >&2; }
# 讀出目前的對話框（不等待；用在同一個對話框改了選項之後）
snap() { sleep 1.2; $M tree "$T" "/out/fpdlg-$1.txt" >/dev/null 2>&1; dshot "$1"; echo "  snap $1" >&2; }
