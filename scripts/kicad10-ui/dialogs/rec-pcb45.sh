#!/bin/sh
# KiCad 10.0.8 設計區塊（15-H3b）第九輪：Apply Design Block Layout 成功的情形。板子是 rec-pcb44 anchor 存下的板子
# （原板加上一個連結到 TestBlocks:blk3 的群組：P1 的複本在 (100, 100)、微孔的複本在 (112, 89)），把群組的成員移開後套用：
# apply1：P1 複本移到 (102, 101) 轉 90°、微孔複本移到 (110, 96)；apply2：只移微孔；apply3：只移 P1（不轉）；
# apply4：兩個封裝的區塊 blk4（輸入由 mkblk4.py 產生：pcb45-in-apply4.kicad_pcb、pcb45-in-blk4）。
# 區塊庫用 rec-pcb43 anchor 存下的 TestBlocks（blk1、blk2、blk3）。
# 執行方式：sh runrec.sh rec-pcb45.sh ["名稱 …"]
P=pcb45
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
  if dlg "open$OPENS"; then nodialogs open; fi
  OPENS=$((OPENS + 1))
}
OPENS=1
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
rm -rf /tmp/cu/db /tmp/blocks; mkdir -p /tmp/cu/db /tmp/blocks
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



resetblocks() { rm -rf /tmp/blocks; mkdir -p /tmp/blocks; cp -r /out/pcb43-anchor-blocks/TestBlocks.kicad_blocks /tmp/blocks/; }

# $1 名稱、$2 P1 複本的新 (at …)、$3 微孔複本的新 (at …)、$4 $5 點選的板座標（微孔的位置）
apply() {
  want "$1" || return 0
  resetblocks; cp -r /out/pcb45-in-blk4/blk4.kicad_block /tmp/blocks/TestBlocks.kicad_blocks/
  sed -e "s/^\t\t(at 100 100)\$/\t\t(at $2)/" -e "s/^\t\t(at 112 89)\$/\t\t(at $3)/" "${6:-/out/pcb44-anchor.kicad_pcb}" > "$D/closeup.kicad_pcb"
  grep -c "(at $2)" "$D/closeup.kicad_pcb" >&2; grep -c "(at $3)" "$D/closeup.kicad_pcb" >&2
  cp "$D/closeup.kicad_pcb" "/out/$P-$1-before.kicad_pcb"
  openpcb
  click "$4" "$5"; frame "$1-sel"
  set -- "$1" $(at "$4" "$5"); rclick "$2" "$3"; popup "PCB ctx linked group (moved member)" "ctx-$1" "blk3 群組的成員移開之後，點選群組"
  if $M popupdo "Apply Design Block Layout" >&2; then
    sleep 3
    if dlg "$1-dlg"; then $M press "$T" OK >&2 || xdotool key Return; sleep 3; dlg "$1-after" && { shot "$1-after"; nodialogs "$1-after"; }; fi
  else echo "$1：沒有 Apply Design Block Layout" >&2; xdotool key Escape; fi
  frame "$1-done"
  xdotool key ctrl+z; sleep 2; frame "$1-undo"; xdotool key ctrl+y; sleep 2; frame "$1-redo"
  savepcb "$1"
  pkill -9 pcbnew; sleep 2
}
# 點群組裡的微孔（P1 的位置上有覆銅區的邊與走線的端點，點下去選到的是它們）
apply apply1 "102 101 90" "110 96" 110 96
apply apply2 "100 100" "110 96" 110 96
apply apply3 "102 101" "112 89" 112 89
# 兩個封裝的區塊 blk4（P1 (95, 106)、P2 (99, 107) 90°、微孔 (107, 95)）：板上群組的 P1 複本在 (100, 100)、微孔在 (112, 89)
# （和 P1 一致），P2 複本在 (110, 100) 90°（和 P1 不一致）——套用後誰不動，誰就是基準
apply apply4 "100 100" "112 89" 112 89 /out/pcb45-in-apply4.kicad_pcb
echo finished
