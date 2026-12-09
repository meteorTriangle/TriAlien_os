#!/bin/sh
# KiCad 10.0.8 設計區塊（15-H3b）第一輪：Design Blocks 面板的樣子與控制項、函式庫與區塊的右鍵選單、
# Manage Design Block Libraries 對話框、Save Selection／Save Board as Design Block 的對話框與寫出的檔案、
# 放置設計區塊後的板子，以及放置出來的群組的右鍵選單（Place／Save to Linked Design Block）。
# 板子是 pcbdemo.py 的 closeup 板；全域的 design-block-lib-table 先放一個空的函式庫 TestBlocks（/tmp/blocks/TestBlocks.kicad_blocks）。
# 執行方式：sh runrec.sh rec-pcb37.sh ["名稱 …"]
P=pcb37
. /t/pcbdraw-lib.sh
CFG=$HOME/.config/kicad/10.0
D=/tmp/cu/db
openpcb() {
  pcbnew "$D/closeup.kicad_pcb" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
  sleep 8; setup_wizard; sleep 1
  W=$(xdotool search --name " — PCB Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  xdotool key Home; sleep 3
  nodialogs open
}
frame() { $M tree " — PCB Editor" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
want() { [ -z "${ONLY:-}" ] || echo " $ONLY " | grep -q " $1 "; }
# 樹狀輸出裡第一個符合的控制項的中心（螢幕座標）
pos() { grep -m1 -- "$1" "$2" | sed -n 's/.*@\(-\{0,1\}[0-9]*\),\(-\{0,1\}[0-9]*\) \([0-9]*\)x\([0-9]*\).*/\1 \2 \3 \4/p' | awk '{printf "%d %d", $1 + $3 / 2, $2 + $4 / 2}'; }
rclick() { xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 3; sleep 1.5; }
popup() { $M popup "$1" "/out/$P-$2.md" "closeup：$3" >&2 || echo "popup 失敗：$2" >&2; }
savepcb() { nodialogs "$1"; xdotool key ctrl+s; sleep 4; setup_wizard; cp "$D/closeup.kicad_pcb" "/out/$P-$1.kicad_pcb"; }
blocks() { rm -rf "/out/$P-$1-blocks"; cp -r /tmp/blocks "/out/$P-$1-blocks"; cp "$CFG/design-block-lib-table" "/out/$P-$1-dbtable.txt" 2>/dev/null || true; }
# 面板裡的函式庫列與區塊列：讀出面板的樹後找名稱
libpos() { frame "$1"; pos "'TestBlocks'" "/out/$P-$1.txt"; }

# 準備：產生板子、先開一次 pcbnew 走完 Setup 精靈，再寫入全域 design-block-lib-table
rm -rf /tmp/cu/db /tmp/blocks; mkdir -p /tmp/cu/db /tmp/blocks/TestBlocks.kicad_blocks
python3 /rec/pcbdemo.py "$D" >/dev/null
cp "$D/closeup.kicad_pcb" "/out/$P-orig.kicad_pcb"
openpcb; pkill -9 pcbnew; sleep 2
ls -la "$CFG" > "/out/$P-cfg-before.txt" 2>&1
cp "$CFG/design-block-lib-table" "/out/$P-dbtable-default.txt" 2>/dev/null || echo "沒有預設的 design-block-lib-table" >&2
cat > "$CFG/design-block-lib-table" <<'EOF'
(design_block_lib_table
  (version 7)
  (lib (name "TestBlocks")(type "KiCad")(uri "/tmp/blocks/TestBlocks.kicad_blocks")(options "")(descr "Test blocks"))
)
EOF

if want panel; then
  openpcb
  frame before
  menu "View/Panels/Design Blocks"; sleep 3
  frame panel
  set -- $(libpos panel-tree)
  if [ -n "${1:-}" ]; then
    rclick "$1" "$2"; popup "PCB design block library ctx" ctx-lib "面板裡的函式庫 TestBlocks（空的）"; shot ctx-lib; xdotool key Escape; sleep 1
    xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1; frame panel-libsel
  else echo "panel：找不到 TestBlocks" >&2; fi
  # 面板空白處的右鍵
  menu "Preferences/Manage Design Block Libraries"; sleep 3
  dlg libs || true; nodialogs libs
  pkill -9 pcbnew; sleep 2
fi

# 全選後在面板的函式庫上按右鍵 › Save Selection as Design Block...
if want savesel; then
  openpcb
  menu "View/Panels/Design Blocks"; sleep 3
  xdotool mousemove 730 480 click 1; sleep 0.5; xdotool key ctrl+a; sleep 1.5
  frame savesel-sel
  set -- $(libpos savesel-panel)
  if [ -n "${1:-}" ]; then
    xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1
    rclick "$1" "$2"; popup "PCB design block library ctx (selection)" ctx-lib-sel "全選後，面板裡的函式庫 TestBlocks"
    $M popupdo "Save Selection as Design Block..." >&2 || { echo "savesel：沒有 Save Selection 項目" >&2; xdotool key Escape; }
    sleep 3
    if dlg savesel-dlg; then
      xdotool type --delay 80 blk1; sleep 1; shot savesel-typed
      $M tree "$T" "/out/$P-savesel-typed.txt" >/dev/null 2>&1
      $M press "$T" OK >&2 || xdotool key Return; sleep 4
      dlg savesel-after || true; nodialogs savesel
    fi
    frame savesel-done
    blocks savesel
  fi
  pkill -9 pcbnew; sleep 2
fi

if want saveboard; then
  openpcb
  menu "View/Panels/Design Blocks"; sleep 3
  set -- $(libpos saveboard-panel)
  if [ -n "${1:-}" ]; then
    xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1
    rclick "$1" "$2"
    $M popupdo "Save Board as Design Block..." >&2 || { echo "saveboard：沒有 Save Board 項目" >&2; xdotool key Escape; }
    sleep 3
    if dlg saveboard-dlg; then
      xdotool type --delay 80 blk2; sleep 1
      $M press "$T" OK >&2 || xdotool key Return; sleep 4
      dlg saveboard-after || true; nodialogs saveboard
    fi
    frame saveboard-done
    blocks saveboard
  fi
  pkill -9 pcbnew; sleep 2
fi

# 放置 blk1：面板裡區塊的右鍵選單、放置中的畫面、點下去之後的板子；放好之後在群組上按右鍵
if want place; then
  openpcb
  menu "View/Panels/Design Blocks"; sleep 3
  frame place-panel
  set -- $(pos "'blk1'" "/out/$P-place-panel.txt")
  if [ -z "${1:-}" ]; then
    # 函式庫是收合的：雙擊展開後再找
    set -- $(pos "'TestBlocks'" "/out/$P-place-panel.txt")
    [ -n "${1:-}" ] && { xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click --repeat 2 --delay 120 1; sleep 2; }
    frame place-panel2
    set -- $(pos "'blk1'" "/out/$P-place-panel2.txt")
  fi
  if [ -n "${1:-}" ]; then
    bx=$1; by=$2
    xdotool mousemove "$bx" "$by"; sleep 0.4; xdotool click 1; sleep 2; frame place-blksel
    rclick "$bx" "$by"; popup "PCB design block ctx" ctx-block "面板裡的區塊 blk1"; shot ctx-block
    $M popupdo "Place Design Block" >&2 || { echo "place：沒有 Place Design Block 項目" >&2; xdotool key Escape; sleep 1; xdotool mousemove "$bx" "$by"; xdotool click --repeat 2 --delay 120 1; }
    sleep 3
    dlg place-dlg && { $M press "$T" OK >&2 || xdotool key Return; sleep 3; }
    set -- $(at 94 92); xdotool mousemove $(($1 - 30)) $(($2 - 30)); sleep 0.5; xdotool mousemove "$1" "$2"; sleep 1.5
    frame place-moving
    xdotool click 1; sleep 3
    dlg place-after && nodialogs place-after
    frame place-done
    savepcb place
    # 放好的東西還是選取中：右鍵
    set -- $(at 94 92); rclick "$1" "$2"; popup "PCB ctx placed design block" ctx-placed "放置 blk1 之後（選取中）"; shot ctx-placed; xdotool key Escape; sleep 1
    xdotool key e; sleep 3; dlg placed-props && nodialogs placed-props
    frame placed-final
  else echo "place：面板裡找不到 blk1" >&2; fi
  pkill -9 pcbnew; sleep 2
fi
echo finished
