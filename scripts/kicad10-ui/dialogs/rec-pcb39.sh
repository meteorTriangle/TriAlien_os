#!/bin/sh
# KiCad 10.0.8 設計區塊（15-H3b）第三輪（rec-pcb38：函式庫要點展開箭頭才會展開；Name 欄要用 settext）：Design Blocks 面板的樣子與控制項、函式庫與區塊的右鍵選單、
# Manage Design Block Libraries 對話框、Save Selection／Save Board as Design Block 的對話框與寫出的檔案、
# 放置設計區塊後的板子，以及放置出來的群組的右鍵選單（Place／Save to Linked Design Block）。
# 板子是 pcbdemo.py 的 closeup 板；全域的 design-block-lib-table 先放一個空的函式庫 TestBlocks（/tmp/blocks/TestBlocks.kicad_blocks）。
# 執行方式：sh runrec.sh rec-pcb37.sh ["名稱 …"]
P=pcb39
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


# 面板打開時畫布變窄：板座標 (X, Y) 在螢幕上是 (505 + (X − 100)·28.3, 312 + (Y − 95)·28.3)（rec-pcb38 place-moving 的狀態列）
pat() { awk -v x="$1" -v y="$2" 'BEGIN{printf "%d %d", 505 + (x - 100) * 28.3 + 0.5, 312 + (y - 95) * 28.3 + 0.5}'; }
pclick() { set -- $(pat "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1; }
expand() { xdotool mousemove 1110 $ROW2; sleep 0.4; xdotool click 1; sleep 1.5; }
# 存成設計區塊：在函式庫上按右鍵 › $1，Name 改成 $2（Keywords、Description 也填），OK；$3 是輸出名稱
saveblock() {
  row $ROW2
  rclick $RX $ROW2; popup "PCB design block library ctx" "ctx-$3" "$3"
  if $M popupdo "$1" >&2; then
    sleep 3
    if dlg "$3-dlg"; then
      $M settext "$T" "Name:" "$2" >&2; $M settext "$T" "Keywords:" "kw1 kw2" >&2; $M settext "$T" "Description:" "Block $2" >&2; sleep 1
      shot "$3-typed"; $M tree "$T" "/out/$P-$3-typed.txt" >/dev/null 2>&1
      $M press "$T" OK >&2 || xdotool key Return; sleep 4
      dlg "$3-after" && nodialogs "$3"
    fi
  else echo "$3：沒有 $1" >&2; xdotool key Escape; fi
  frame "$3-done"
  blocks "$3"
}

# 只選一個封裝（P1，框選）和一條走線後存成 blk1；全部存成 blk2（Save Board）
if want save; then
  openpanel
  set -- $(pat 93.5 103.5); a=$1; b=$2; set -- $(pat 96.5 107.5)
  xdotool mousemove $a $b; sleep 0.3; xdotool mousedown 1; sleep 0.3; xdotool mousemove $(( (a + $1) / 2 )) $(( (b + $2) / 2 )); sleep 0.3; xdotool mousemove $1 $2; sleep 0.5; xdotool mouseup 1; sleep 1.5
  frame save-sel
  saveblock "Save Selection as Design Block..." blk1 savesel
  xdotool key Escape; sleep 1
  saveblock "Save Board as Design Block..." blk2 saveboard
  pkill -9 pcbnew; sleep 2
fi

# 展開函式庫、選 blk1（說明與預覽）、區塊的右鍵選單
if want browse; then
  openpanel
  row $ROW2; expand; frame expanded
  row $ROW3; sleep 1.5; frame blksel
  rclick $RX $ROW3; popup "PCB design block ctx" ctx-block "面板裡的區塊 blk1"; shot ctx-block; xdotool key Escape; sleep 1
  xdotool mousemove 1180 154; sleep 0.3; xdotool click 1; sleep 0.5; xdotool type --delay 100 blk2; sleep 2; frame filter
  pkill -9 pcbnew; sleep 2
fi

# 放置 blk1：區塊右鍵 › 放置（或雙擊），移到 (99.5, 92) 點下去；$2 是放置前要做的事
place() {
  name=$1
  openpanel
  row $ROW2; expand; row $ROW3; sleep 1
  eval "${2:-}"
  rclick $RX $ROW3
  if ! $M popupdo "Place Design Block" >&2; then echo "$name：右鍵沒有 Place Design Block，改雙擊" >&2; xdotool key Escape; sleep 1; xdotool mousemove $RX $ROW3; sleep 0.3; xdotool click --repeat 2 --delay 120 1; fi
  sleep 3
  dlg $name-dlg && { $M press "$T" OK >&2 || xdotool key Return; sleep 3; }
  set -- $(pat 99.5 92); xdotool mousemove $(($1 - 30)) $(($2 - 30)); sleep 0.5; xdotool mousemove "$1" "$2"; sleep 1.5
  frame $name-moving
  xdotool click 1; sleep 3
  dlg $name-after && nodialogs $name-after
  frame $name-done
  savepcb $name
}
if want place; then
  place place
  pclick 99.5 92; frame placed-sel
  set -- $(pat 99.5 92); rclick "$1" "$2"; popup "PCB ctx placed design block" ctx-placed "放置 blk1 之後，點選放好的東西"; shot ctx-placed; xdotool key Escape; sleep 1
  xdotool key e; sleep 3; dlg placed-props && nodialogs placed-props
  frame placed-final
  pkill -9 pcbnew; sleep 2
fi
if want placenogrp; then
  place placenogrp 'xdotool mousemove 1112 807; sleep 0.4; xdotool click 1; sleep 1'
  pkill -9 pcbnew; sleep 2
fi
if want placekeep; then
  place placekeep 'xdotool mousemove 1112 830; sleep 0.4; xdotool click 1; sleep 1'
  pkill -9 pcbnew; sleep 2
fi
if want placerep; then
  place placerep 'xdotool mousemove 1112 784; sleep 0.4; xdotool click 1; sleep 1'
  set -- $(pat 104.5 92); xdotool mousemove "$1" "$2"; sleep 1.5; frame placerep-second
  xdotool click 1; sleep 3; xdotool key Escape; sleep 1; frame placerep-done2
  savepcb placerep2
  pkill -9 pcbnew; sleep 2
fi
echo finished
