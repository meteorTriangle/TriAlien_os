#!/bin/sh
# KiCad 10.0.8 原理圖的設計區塊（13B，D15-32）第二輪：存整張圖紙的 uuid、Update Design Block from Current Sheet／Selection 的
# 確認與寫出的檔、只有一個符號的區塊的放置錨點、放進已有 R1 的 dst2（Keep annotations 關／開）、放好的群組的點選、刪除與
# Ungroup、Place repeated copies。
# 專案是 sdbdemo.py 的 src、dst、dst2（另一個根 uuid、已有 R1）；全域 design-block-lib-table 放一個空的 TestBlocks。
# 執行方式：sh runrec.sh rec-sdb2.sh ["名稱 …"]
P=sdb2
. /t/common.sh
CFG=$HOME/.config/kicad/10.0
D=/tmp/sdb
shot() { import -window root "/out/$P-$1.png"; }
want() { [ -z "${ONLY:-}" ] || echo " $ONLY " | grep -q " $1 "; }
menu() { $M open " — Schematic Editor" "$1" >&2; sleep 1.5; }
frame() { $M tree " — Schematic Editor" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
# 樹狀輸出裡第一個符合的控制項的中心（螢幕座標）
pos() { grep -m1 -- "$1" "$2" | sed -n 's/.*@\(-\{0,1\}[0-9]*\),\(-\{0,1\}[0-9]*\) \([0-9]*\)x\([0-9]*\).*/\1 \2 \3 \4/p' | awk '{printf "%d %d", $1 + $3 / 2, $2 + $4 / 2}'; }
rclick() { xdotool mousemove "$1" "$2"; sleep 0.5; xdotool click 3; sleep 1.5; }
popup() { $M popup "$1" "/out/$P-$2.md" "sdb：$3" >&2 || echo "popup 失敗：$2" >&2; }
blocks() { rm -rf "/out/$P-$1-blocks"; cp -r /tmp/blocks "/out/$P-$1-blocks"; }
# 目前最上層的非編輯器視窗（對話框）：讀出控制項樹並截圖
dlg() {
  T=''
  for _ in $(seq 30); do
    T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — Schematic Editor$' | grep -v '^$' | head -1)
    [ -n "$T" ] && break; sleep 0.5
  done
  sleep 1.5
  echo "$1: $T" >&2
  [ -n "$T" ] || return 1
  $M tree "$T" "/out/$P-$1.txt" >/dev/null 2>&1
  shot "$1"
}
nodialogs() {
  for _ in 1 2 3 4; do
    extra=$($M list 2>/dev/null | sed 's/^[a-z]* | //' | grep -v -- " — Schematic Editor$" | grep -v '^$' | head -1)
    [ -z "$extra" ] && return 0
    echo "$1: 關掉 $extra" >&2; xdotool key Escape; sleep 1.5
  done
}
opensch() {
  # xdg-desktop-portal-gtk 會一直佔 CPU，讓讀選單樹變得很慢（rec-sdb1 第三輪）；開編輯器前停掉
  pkill -f xdg-desktop-portal-gtk 2>/dev/null || true
  eeschema "$D/$1/$1.kicad_sch" >/dev/null 2>&1 &
  for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
  sleep 8; setup_wizard; sleep 1
  W=$(xdotool search --name " — Schematic Editor" | head -1)
  xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
  xdotool windowactivate --sync "$W"; sleep 1
  xdotool mousemove 700 470 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  nodialogs open
  # 面板：設定會記住開著，沒開時才從選單打開
  $M tree " — Schematic Editor" /tmp/probe.txt >/dev/null 2>&1
  grep "check box 'Place as sheet'" /tmp/probe.txt >&2
  grep "check box 'Place as sheet'" /tmp/probe.txt | grep -qv hidden || { menu "View/Panels/Design Blocks"; sleep 3; }
  $M tree " — Schematic Editor" /tmp/probe.txt >/dev/null 2>&1; grep "check box 'Place as sheet'" /tmp/probe.txt >&2
  # 獨立開 eeschema 時面板不會載入函式庫（rec-sdb1 diag、diag2：等 45 秒也只有 Recently Used）；
  # Manage Design Block Libraries 按 OK 之後才出現（diag3）
  menu "Preferences/Manage Design Block Libraries"; sleep 3
  t=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -x "Design Block Libraries" | head -1)
  [ -n "$t" ] && { $M press "$t" OK >&2 || xdotool key Return; sleep 3; }
  $M tree " — Schematic Editor" /tmp/probe.txt >/dev/null 2>&1; grep "check box 'Place as sheet'" /tmp/probe.txt >&2
  xdotool mousemove 700 470 click 1; sleep 0.5; xdotool key Escape; sleep 0.3
  xdotool key Home; sleep 2
}
savesch() { nodialogs "$1"; xdotool key ctrl+s; sleep 4; setup_wizard; nodialogs "$1-save"; cp "$D/$2/$2.kicad_sch" "/out/$P-$1.kicad_sch"; }
# 面板的樹（rec-sdb1 diag3-after）：列不在無障礙樹裡，用固定座標；第 1 列 -- Recently Used -- @172、第 2 列 TestBlocks @197，列高 25
RX=1160; row() { echo "$RX $((172 + 25 * ($1 - 1)))"; }
libpos() { frame "$1"; row 2; }

# 準備：專案、先開一次 eeschema 走完 Setup 精靈，再寫入全域 design-block-lib-table
rm -rf "$D" /tmp/blocks; mkdir -p "$D" /tmp/blocks/TestBlocks.kicad_blocks
python3 /rec/sdbdemo.py "$D" >/dev/null
rm -rf /tmp/dst-orig /tmp/dst2-orig; cp -r "$D/dst" /tmp/dst-orig; cp -r "$D/dst2" /tmp/dst2-orig
cp "$D/src/src.kicad_sch" "/out/$P-src-orig.kicad_sch"
eeschema "$D/src/src.kicad_sch" >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — Schematic Editor" && break; sleep 1; done
sleep 6; setup_wizard; pkill -9 eeschema; sleep 2
cat > "$CFG/design-block-lib-table" <<'EOF'
(design_block_lib_table
  (version 7)
  (lib (name "TestBlocks")(type "KiCad")(uri "/tmp/blocks/TestBlocks.kicad_blocks")(options "")(descr "Test blocks"))
)
EOF


# 縮放 0.61（Home）時畫面與圖紙座標（rec-sdb1 place-moving：(650,450) 是 (125.73, 99.06) mm，2.215 px/mm）
sat() { awk -v x="$1" -v y="$2" 'BEGIN{printf "%d %d", 650 + (x - 125.73) * 2.215 + 0.5, 450 + (y - 99.06) * 2.215 + 0.5}'; }
# 點一下圖紙座標 (x, y) 的物件：游標移過去、滾輪放大三格（游標下的點不動），點一下，再 Home
pick() { set -- $(sat "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 4; sleep 0.4; xdotool click 4; sleep 0.4; xdotool click 4; sleep 1; xdotool click 1; sleep 1; }

# 存選取：右鍵函式庫列 › Save Selection as Design Block...，名稱欄輸入 $1
selsave() {
  rclick $(row 2)
  $M popupdo "Save Selection as Design Block..." >&2 || { echo "$1：沒有 Save Selection" >&2; xdotool key Escape; return 1; }
  sleep 3
  dlg "$1-dlg" || return 1
  set -- "$1" $(sed -n '1s/.*@\([0-9]*\),\([0-9]*\).*/\1 \2/p' "/out/$P-$1-dlg.txt")
  xdotool mousemove $(($2 + 245)) $(($3 + 285)); sleep 0.3; xdotool click --repeat 3 --delay 100 1; sleep 0.5
  xdotool type --delay 80 "$1"; sleep 1
  $M press "$T" OK >&2 || xdotool key Return; sleep 4
  dlg "$1-after" || true; nodialogs "$1"
}

# 存整張圖紙（Root）與 R2 一個符號（blk3）、R1 一個符號（blk1）；之後 Update Design Block from Current Sheet／Selection
if want blocks; then
  opensch src
  rclick $(row 2)
  $M popupdo "Save Current Sheet as Design Block..." >&2 && { sleep 3; dlg root-dlg && { $M press "$T" OK >&2 || xdotool key Return; sleep 4; nodialogs root; }; }
  blocks root
  pick 120.65 100.33; frame blk3-sel
  selsave blk3; blocks blk3
  xdotool key Home; sleep 1.5; xdotool mousemove 700 470; xdotool key Escape; sleep 0.5
  pick 100.33 100.33; frame blk1-sel
  selsave blk1; blocks blk1
  savesch blocks-src src
  # 區塊列（展開後：第 3 列 blk1、第 4 列 blk3、第 5 列 Root）：blk1 › Update Design Block from Current Sheet → 確認對話框
  xdotool key Home; sleep 1.5; xdotool mousemove 700 470; xdotool key Escape; sleep 0.5
  frame blocks-tree
  # blk1（第 3 列）被整張圖紙蓋掉；之後的段落用 blk3 與 Root
  set -- $(row 3); xdotool mousemove "$1" "$2"; sleep 0.3; xdotool click 1; sleep 1
  rclick $(row 3); popup "Schematic design block ctx (no selection)" ctx-block "沒有選取時，面板裡的區塊 blk1"
  $M popupdo "Update Design Block from Current Sheet" >&2 && { sleep 3; dlg upsheet-dlg && { $M press "$T" Overwrite >&2 || $M press "$T" OK >&2 || xdotool key Return; sleep 3; dlg upsheet-after || true; nodialogs upsheet; }; }
  blocks upsheet
  pkill -9 eeschema; sleep 2
fi

# 放置：$1 段落、$2 區塊、$3 目標圖（dst／dst2，先還原）、$4 放置前要做的事
place() {
  rm -rf "$D/$3"; cp -r "/tmp/$3-orig" "$D/$3"
  opensch "$3"
  eval "${4:-}"
  xdotool mousemove 1230 116; sleep 0.3; xdotool click 1; sleep 0.5; xdotool key ctrl+a; xdotool type --delay 80 "$2"; sleep 2
  rclick $(row 2)
  $M popupdo "Place Design Block" >&2 || { echo "$1：右鍵沒有 Place Design Block" >&2; xdotool key Escape; sleep 1; }
  sleep 3
  dlg "$1-dlg" && { $M press "$T" OK >&2 || xdotool key Return; sleep 3; }
  xdotool mousemove 600 400; sleep 1; xdotool mousemove 650 450; sleep 1.5
  frame "$1-moving"
}
# 一個符號的區塊（blk3 = R2）放進 dst：錨點
if want single; then
  place single blk3 dst
  xdotool click 1; sleep 2; dlg single-after && nodialogs single-after
  xdotool key Escape; sleep 1; frame single-after
  savesch single dst
  pkill -9 eeschema; sleep 2
fi
# Place repeated copies：放兩次（第二次在 (750,500)）再 Esc
if want repeat; then
  place repeat blk3 dst 'xdotool mousemove 1112 761; sleep 0.4; xdotool click 1; sleep 1'
  xdotool click 1; sleep 2; xdotool mousemove 750 500; sleep 1.5; frame repeat-second
  xdotool click 1; sleep 2; xdotool key Escape; sleep 1; xdotool key Escape; sleep 1
  savesch repeat dst
  pkill -9 eeschema; sleep 2
fi
# 放進已有 R1 的 dst2：Keep annotations 關（預設）與開
if want conflict; then
  place conflict Root dst2
  xdotool click 1; sleep 2; dlg conflict-after && nodialogs conflict-after
  xdotool key Escape; sleep 1; savesch conflict dst2
  pkill -9 eeschema; sleep 2
fi
if want conflictkeep; then
  place conflictkeep Root dst2 'xdotool mousemove 1112 830; sleep 0.4; xdotool click 1; sleep 1'
  xdotool click 1; sleep 2; dlg conflictkeep-after && nodialogs conflictkeep-after
  xdotool key Escape; sleep 1; savesch conflictkeep dst2
  pkill -9 eeschema; sleep 2
fi
# 放好的群組（Root 放進 dst）：點成員 → 選到什麼；Ungroup；再放一次後 Delete
if want group; then
  place group Root dst
  xdotool click 1; sleep 2; xdotool key Escape; sleep 1
  # 放下後 R1 在 (125.73, 102.87)（rec-sdb1 place）
  pick 125.73 102.87; frame group-click
  set -- $(sat 125.73 102.87); rclick "$1" "$2"; $M popupdo "Ungroup Items" >&2 || { echo "group：沒有 Ungroup Items" >&2; xdotool key Escape; }
  sleep 1.5; frame group-ungrouped
  savesch group-ungroup dst
  xdotool key ctrl+z; sleep 1.5; xdotool key Home; sleep 1.5
  pick 125.73 102.87; xdotool key Delete; sleep 1.5; frame group-deleted
  savesch group-delete dst
  pkill -9 eeschema; sleep 2
fi
echo finished
