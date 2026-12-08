#!/bin/sh
# KiCad 10.0.8 Board Setup（15-G）：vme-wren 的每一頁（樹在左邊，wx 自繪，用座標點）；自訂規則編譯失敗時的 DRC 與 Custom Rules 頁；
# Net Inspector 面板、Edit Teardrops 對話框。
# 執行方式：sh runrec.sh rec-pcb19.sh ["名稱 …"]
P=pcb19
. /t/pcbdraw-lib.sh
openpath() {
  pcbnew "$1" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 8; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  xdotool key Home; sleep 3
  nodialogs open
}
openlab() { rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/out/mlabs/$1/." /tmp/b/; openpath "/tmp/b/$1.kicad_pcb"; }
openboard() { rm -rf /tmp/b; mkdir -p /tmp/b; cp -r "/corpus/demos/$1/." /tmp/b/; openpath "/tmp/b/$2.kicad_pcb"; }
again() { $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
drcopen() {
  menu "Inspect/Design Rules Checker"
  dlg "$1-open" || return 1
  dlgclick 30 45
  $M press "$T" "Run DRC" >&2; sleep "${2:-10}"
  again "$1-run"
}
# 分頁標題上的數字（$1：Violations／Unconnected Items）
tabcount() { $M tree "$T" /tmp/tree.txt >/dev/null 2>&1; sed -n "s/.*page tab '$1 (\([0-9]*\))'.*/\1/p" /tmp/tree.txt | head -1; }
# 第一列按右鍵、點選單第一項（Exclude this violation），直到分頁的數字是 0
drain() {
  for _ in $(seq 40); do
    n=$(tabcount "$1"); echo "drain $1: ${n:-?}" >&2
    [ -z "$n" ] && return 1
    [ "$n" -eq 0 ] && return 0
    k=$n; [ "$k" -gt 12 ] && k=12
    for _ in $(seq "$k"); do
      set -- "$1" $(dlgpos 200 121)
      xdotool mousemove "$2" "$3" click 3; sleep 0.8
      xdotool mousemove $(($2 + 60)) $(($3 + 16)) click 1; sleep 1.2
    done
  done
}
savepro() {
  nodialogs "$1"
  W=$(xdotool search --name " — PCB Editor" | head -1); xdotool windowactivate --sync "$W"; sleep 1
  xdotool key ctrl+s; sleep 4; setup_wizard
  cp /tmp/b/*.kicad_pro "/out/$P-$1.kicad_pro" 2>/dev/null
}
waitwin() { for _ in $(seq 20); do w=$(xdotool search --name "^$1\$" 2>/dev/null | head -1); [ -n "$w" ] && { echo "$w"; return 0; }; sleep 0.5; done; return 1; }
exp() {
  name=$1
  if [ -n "${ONLY:-}" ] && ! echo " $ONLY " | grep -q " $name "; then return 0; fi
  shift
  eval "$1"
  nodialogs "$name"
  pkill -9 pcbnew; sleep 2
}

# Board Setup 左邊樹的列（相對於對話框左上角的 y；x 取文字中段），標題列 21 px 一列
PAGES="32:stackup 53:layers 74:physical 95:finish 116:mask 137:hatch 158:textgfx 179:defaults 200:formatting 221:textvars 242:rules 263:constraints 284:predefined 305:teardrops 326:tuning 347:profiles 368:netclasses 389:compclasses 410:custom 431:severity 452:boarddata 473:embedded"
tour() {
  for e in $PAGES; do
    y=${e%%:*}; n=${e#*:}
    dlgclick 100 "$y"; sleep 1.5
    again "$1-$n"
  done
}

exp bs 'openboard vme-wren vme-wren
  menu "File/Board Setup..."
  dlg bs-open || return
  tour bs
  dlgclick 856 572; sleep 2
'

# 自訂規則編譯失敗：DRC 對話框的訊息、Show design rules 連結、Custom Rules 頁的 Check rule syntax
exp bad 'openlab edge
  drcopen bad 30
  dlgclick 420 118; sleep 4
  if w=$(waitwin "Board Setup"); then
    T="Board Setup"; $M tree "$T" "/out/$P-bad-setup.txt" >/dev/null 2>&1; shot bad-setup
    $M press "Board Setup" "Check rule syntax" >&2 || true; sleep 2; again bad-check
    xdotool key Escape; sleep 1.5
  fi
'

# Net Inspector：View 選單裡的面板開關
exp ni 'openboard pic_programmer pic_programmer
  $M popup " — PCB Editor" "/out/$P-view-menu.md" "PCB Editor 的 View 選單" >&2 || true
  $M open " — PCB Editor" "View/Panels/Net Inspector" >&2 || $M open " — PCB Editor" "View/Net Inspector" >&2
  sleep 3; shot ni-open
  $M tree " — PCB Editor" "/out/$P-ni-tree.txt" >/dev/null 2>&1
'

# Edit Teardrops
exp td 'openboard pic_programmer pic_programmer
  menu "Edit/Edit Teardrops..."
  dlg td-open || return
  xdotool key Escape; sleep 1
'

ls -la /out/pcb19-* >&2
