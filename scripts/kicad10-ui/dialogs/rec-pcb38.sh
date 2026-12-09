#!/bin/sh
# KiCad 10.0.8 設計區塊（15-H3b）第二輪（第一輪 rec-pcb37 的面板列沒有名稱，改用量到的座標）：Design Blocks 面板的樣子與控制項、函式庫與區塊的右鍵選單、
# Manage Design Block Libraries 對話框、Save Selection／Save Board as Design Block 的對話框與寫出的檔案、
# 放置設計區塊後的板子，以及放置出來的群組的右鍵選單（Place／Save to Linked Design Block）。
# 板子是 pcbdemo.py 的 closeup 板；全域的 design-block-lib-table 先放一個空的函式庫 TestBlocks（/tmp/blocks/TestBlocks.kicad_blocks）。
# 執行方式：sh runrec.sh rec-pcb37.sh ["名稱 …"]
P=pcb38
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


# 面板的列（rec-pcb37 panel：Item 樹 @1100,173，列高 23；第 1 列 -- Recently Used --、第 2 列 TestBlocks）
ROW1=210; ROW2=235; ROW3=258; ROW4=281; RX=1160
row() { xdotool mousemove $RX "$1"; sleep 0.4; xdotool click 1; sleep 1; }
openpanel() { openpcb; menu "View/Panels/Design Blocks"; sleep 3; }

if want ctx; then
  openpanel
  rclick $RX $ROW2; popup "PCB design block library ctx" ctx-lib "面板裡的函式庫 TestBlocks（空的）"; shot ctx-lib; xdotool key Escape; sleep 1
  rclick $RX $ROW1; popup "PCB design block recent ctx" ctx-recent "面板裡的 -- Recently Used --"; xdotool key Escape; sleep 1
  rclick 1250 300; popup "PCB design block empty ctx" ctx-empty "面板樹的空白處"; xdotool key Escape; sleep 1
  xdotool mousemove 1386 155; sleep 0.4; xdotool click 1; sleep 1.5
  popup "PCB design block settings" gear "面板右上的齒輪按鈕"; shot gear; xdotool key Escape; sleep 1
  row $ROW2; frame libsel
  pkill -9 pcbnew; sleep 2
fi

# 全選後在函式庫上按右鍵 › Save Selection as Design Block...
if want savesel; then
  openpanel
  xdotool mousemove 575 480 click 1; sleep 0.5; xdotool key ctrl+a; sleep 1.5
  frame savesel-sel
  row $ROW2
  rclick $RX $ROW2; popup "PCB design block library ctx (selection)" ctx-lib-sel "全選後，面板裡的函式庫 TestBlocks"
  if $M popupdo "Save Selection as Design Block..." >&2; then
    sleep 3
    if dlg savesel-dlg; then
      xdotool type --delay 80 blk1; sleep 1; shot savesel-typed
      $M tree "$T" "/out/$P-savesel-typed.txt" >/dev/null 2>&1
      $M press "$T" OK >&2 || xdotool key Return; sleep 4
      dlg savesel-after && nodialogs savesel
    fi
  else echo "savesel：沒有 Save Selection 項目" >&2; xdotool key Escape; fi
  frame savesel-done
  blocks savesel
  pkill -9 pcbnew; sleep 2
fi

if want saveboard; then
  openpanel
  row $ROW2
  rclick $RX $ROW2
  if $M popupdo "Save Board as Design Block..." >&2; then
    sleep 3
    if dlg saveboard-dlg; then
      xdotool type --delay 80 blk2; sleep 1
      $M press "$T" OK >&2 || xdotool key Return; sleep 4
      dlg saveboard-after && nodialogs saveboard
    fi
  else echo "saveboard：沒有 Save Board 項目" >&2; xdotool key Escape; fi
  frame saveboard-done
  blocks saveboard
  pkill -9 pcbnew; sleep 2
fi

# 放置 blk1：展開函式庫、選區塊（說明與預覽）、區塊的右鍵選單、放置中與放好之後；放好的群組的右鍵選單與 E
place() {
  name=$1
  openpanel
  frame $name-panel
  xdotool mousemove $RX $ROW2; sleep 0.4; xdotool click --repeat 2 --delay 120 1; sleep 2
  frame $name-expanded
  row $ROW3; sleep 1; frame $name-blksel
  eval "${2:-}"
  rclick $RX $ROW3; popup "PCB design block ctx" ctx-block "面板裡的區塊 blk1"; shot ctx-block
  if ! $M popupdo "Place Design Block" >&2; then echo "$name：沒有 Place Design Block，改雙擊" >&2; xdotool key Escape; sleep 1; xdotool mousemove $RX $ROW3; xdotool click --repeat 2 --delay 120 1; fi
  sleep 3
  dlg $name-dlg && { $M press "$T" OK >&2 || xdotool key Return; sleep 3; }
  set -- $(at 94 92); xdotool mousemove $(($1 - 30)) $(($2 - 30)); sleep 0.5; xdotool mousemove "$1" "$2"; sleep 1.5
  frame $name-moving
  xdotool click 1; sleep 3
  dlg $name-after && nodialogs $name-after
  frame $name-done
  savepcb $name
}
if want place; then
  place place
  set -- $(at 94 92); rclick "$1" "$2"; popup "PCB ctx placed design block" ctx-placed "放置 blk1 之後（選取中）"; shot ctx-placed; xdotool key Escape; sleep 1
  xdotool key e; sleep 3; dlg placed-props && nodialogs placed-props
  frame placed-final
  pkill -9 pcbnew; sleep 2
fi
# 不勾 Place as group
if want placenogrp; then
  place placenogrp 'xdotool mousemove 1112 807; sleep 0.4; xdotool click 1; sleep 1'
  pkill -9 pcbnew; sleep 2
fi
echo finished
