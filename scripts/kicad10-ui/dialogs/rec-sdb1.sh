#!/bin/sh
# KiCad 10.0.8 原理圖的設計區塊（13B，D15-32）第一輪：Design Blocks 面板（控制項、放置選項）、函式庫／區塊／空白處的右鍵選單、
# Save Current Sheet／Save Selection as Design Block 的對話框與寫出的檔、存選取後的選取狀態，以及把區塊放進另一張圖
# （預設選項與 Place as sheet）後存出的原理圖。
# 專案是 sdbdemo.py 的 src（R1、R2、線、標籤 NET_A）與 dst（一條線）；全域 design-block-lib-table 放一個空的 TestBlocks。
# 執行方式：sh runrec.sh rec-sdb1.sh ["名稱 …"]
P=sdb1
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
rm -rf /tmp/dst-orig; cp -r "$D/dst" /tmp/dst-orig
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

# 診斷：庫表在開啟 eeschema 前後的內容；空的庫與放了種子區塊的庫在面板裡的樣子
if want diag; then
  cp "$CFG/design-block-lib-table" "/out/$P-diag-table-written.txt"
  opensch src
  frame diag-empty
  cp "$CFG/design-block-lib-table" "/out/$P-diag-table-opened.txt"; ls -la "$CFG" > "/out/$P-diag-cfg.txt"
  pkill -9 eeschema; sleep 2
  mkdir -p /tmp/blocks/TestBlocks.kicad_blocks/seed.kicad_block
  cp "$D/src/src.kicad_sch" /tmp/blocks/TestBlocks.kicad_blocks/seed.kicad_block/seed.kicad_sch
  printf '{\n"description": "",\n"keywords": "",\n"fields": {}\n}' > /tmp/blocks/TestBlocks.kicad_blocks/seed.kicad_block/seed.json
  opensch src
  frame diag-seed
  cp "$CFG/design-block-lib-table" "/out/$P-diag-table-seed.txt"
  pkill -9 eeschema; sleep 2
  rm -rf /tmp/blocks/TestBlocks.kicad_blocks/seed.kicad_block
fi

# 診斷 2：函式庫是不是在背景載入：開啟後 0、20、45 秒各拍一次，再在 Filter 輸入 T
if want diag2; then
  opensch src
  shot diag2-0; sleep 20; shot diag2-20; sleep 25; frame diag2-45
  xdotool mousemove 1230 116 click 1; sleep 0.5; xdotool type T; sleep 2; shot diag2-filter
  pkill -9 eeschema; sleep 2
fi

# 診斷 3：Preferences › Manage Design Block Libraries 的對話框；按 OK 之後面板有沒有重新整理
if want diag3; then
  opensch src
  menu "Preferences/Manage Design Block Libraries"; sleep 3
  dlg diag3-libs || true
  [ -n "$T" ] && { $M press "$T" OK >&2 || xdotool key Return; sleep 3; }
  nodialogs diag3; frame diag3-after
  pkill -9 eeschema; sleep 2
fi

if want panel; then
  opensch src
  frame panel
  set -- $(libpos panel-tree)
  if [ -n "${1:-}" ]; then
    rclick "$1" "$2"; popup "Schematic design block library ctx" ctx-lib "面板裡的函式庫 TestBlocks（空的）"; shot ctx-lib; xdotool key Escape; sleep 1
    xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1; frame panel-libsel
    # 樹下面的空白處
    rclick "$1" $(($2 + 200)); popup "Schematic design block panel ctx (empty)" ctx-none "面板的空白處"; shot ctx-none; xdotool key Escape; sleep 1
  else echo "panel：找不到 TestBlocks" >&2; fi
  pkill -9 eeschema; sleep 2
fi

# 在函式庫上按右鍵 › Save Current Sheet as Design Block...
if want savesheet; then
  opensch src
  set -- $(libpos savesheet-panel)
  if [ -n "${1:-}" ]; then
    xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1
    rclick "$1" "$2"
    $M popupdo "Save Current Sheet as Design Block..." >&2 || { echo "savesheet：沒有項目" >&2; xdotool key Escape; }
    sleep 3
    if dlg savesheet-dlg; then
      # 名稱保留預設（rec-sdb1 第一輪：Name 是 Root，焦點在欄位表格）
      $M press "$T" OK >&2 || xdotool key Return; sleep 4
      dlg savesheet-after || true; nodialogs savesheet
    fi
    frame savesheet-done
    blocks savesheet
  fi
  pkill -9 eeschema; sleep 2
fi

# 存選取（rec-sdb1 第三輪：圖紙縮放 0.61 時元件很小，先 View › Zoom to Objects）：框選畫布左半（只有 R1）存成 blk1，
# 之後的選取、存檔與區塊的右鍵選單；再 Ctrl+A 存成 blk2
selsave() {
  rclick $(row 2); popup "Schematic design block library ctx ($1)" "ctx-lib-$1" "有選取時，面板裡的函式庫 TestBlocks"
  $M popupdo "Save Selection as Design Block..." >&2 || { echo "$1：沒有 Save Selection" >&2; xdotool key Escape; return 1; }
  sleep 3
  dlg "$1-dlg" || return 1
  set -- "$1" $(sed -n '1s/.*@\([0-9]*\),\([0-9]*\).*/\1 \2/p' "/out/$P-$1-dlg.txt")
  xdotool mousemove $(($2 + 245)) $(($3 + 285)); sleep 0.3; xdotool click --repeat 3 --delay 100 1; sleep 0.5
  xdotool type --delay 80 "$1"; sleep 1; shot "$1-typed"
  $M press "$T" OK >&2 || xdotool key Return; sleep 4
  dlg "$1-after" || true; nodialogs "$1"
}
if want savesel; then
  opensch src
  menu "View/Zoom to Objects"; sleep 2
  xdotool mousemove 350 95; sleep 0.3; xdotool mousedown 1; sleep 0.3; xdotool mousemove 500 400; sleep 0.3; xdotool mousemove 700 835; sleep 0.5; xdotool mouseup 1; sleep 1.5
  frame savesel-sel
  selsave blk1 && {
    frame blk1-done; blocks blk1
    savesch blk1-src src
    # 存完之後選取還在時，區塊 blk1（第 3 列）的右鍵選單
    rclick $(row 3); popup "Schematic design block ctx (selection)" ctx-block-sel "選取還在時，面板裡的區塊 blk1"; shot ctx-block-sel; xdotool key Escape; sleep 1
  }
  xdotool mousemove 700 470; sleep 0.3; xdotool key Escape; sleep 0.5; xdotool key ctrl+a; sleep 1.5
  frame blk2-sel
  selsave blk2 && { frame blk2-done; blocks blk2; savesch blk2-src src; }
  pkill -9 eeschema; sleep 2
fi

# 放置：dst 還原成原本的檔，Filter 輸入區塊名（符合的區塊在第 2 列），右鍵 › Place Design Block，游標移到 (650,450) 點一下
# $1 段落名、$2 區塊、$3 放置前要做的事（勾選面板下面的選項）
place() {
  rm -rf "$D/dst"; cp -r /tmp/dst-orig "$D/dst"
  opensch dst
  eval "${3:-}"
  xdotool mousemove 1230 116; sleep 0.3; xdotool click 1; sleep 0.5; xdotool key ctrl+a; xdotool type --delay 80 "$2"; sleep 2
  frame "$1-filter"
  rclick $(row 2)
  if ! $M popupdo "Place Design Block" >&2; then echo "$1：右鍵沒有 Place Design Block，改雙擊" >&2; xdotool key Escape; sleep 1; set -- "$1" "$2" $(row 2); xdotool mousemove "$3" "$4"; sleep 0.3; xdotool click --repeat 2 --delay 120 1; set -- "$1" "$2"; fi
  sleep 3
  dlg "$1-dlg" && { $M press "$T" OK >&2 || xdotool key Return; sleep 3; }
  xdotool mousemove 600 400; sleep 1; xdotool mousemove 650 450; sleep 1.5
  frame "$1-moving"
}
if want place; then
  place place blk1
  xdotool click 1; sleep 2; dlg place-after && nodialogs place-after
  frame place-after
  # 放好的區塊：點一下看選到什麼、右鍵選單
  xdotool key Escape; sleep 0.5; xdotool mousemove 650 450; sleep 0.3; xdotool click 1; sleep 1; frame place-click
  rclick 650 450; popup "Schematic ctx placed design block" ctx-placed "放置 blk1 之後，點選放好的物件"; shot ctx-placed; xdotool key Escape; sleep 1
  savesch place dst
  pkill -9 eeschema; sleep 2
fi
if want placeall; then
  place placeall blk2
  xdotool click 1; sleep 2; dlg placeall-after && nodialogs placeall-after
  frame placeall-after; xdotool key Escape; sleep 1
  savesch placeall dst
  pkill -9 eeschema; sleep 2
fi
if want placenogrp; then
  place placenogrp blk2 'xdotool mousemove 1112 784; sleep 0.4; xdotool click 1; sleep 1'
  xdotool click 1; sleep 2; dlg placenogrp-after && nodialogs placenogrp-after
  xdotool key Escape; sleep 1; savesch placenogrp dst
  pkill -9 eeschema; sleep 2
fi
if want placekeep; then
  place placekeep blk2 'xdotool mousemove 1112 830; sleep 0.4; xdotool click 1; sleep 1'
  xdotool click 1; sleep 2; dlg placekeep-after && nodialogs placekeep-after
  xdotool key Escape; sleep 1; savesch placekeep dst
  pkill -9 eeschema; sleep 2
fi
# Place as sheet：勾選 Place as sheet 再放 blk2；圖紙用兩次點擊畫（左上、右下）
if want sheet; then
  place sheet blk2 'xdotool mousemove 1112 807; sleep 0.4; xdotool click 1; sleep 1'
  xdotool click 1; sleep 1.5
  xdotool mousemove 800 550; sleep 1.5; frame sheet-drag
  xdotool click 1; sleep 2
  dlg sheet-dlg && { $M press "$T" OK >&2 || xdotool key Return; sleep 3; }
  nodialogs sheet
  frame sheet-after
  xdotool key Escape; sleep 1
  savesch sheet dst
  ls -la "$D/dst" > "/out/$P-sheet-files.txt"
  for f in "$D"/dst/*.kicad_sch; do [ "$f" = "$D/dst/dst.kicad_sch" ] || cp "$f" "/out/$P-sheet-child-$(basename "$f")"; done
  pkill -9 eeschema; sleep 2
fi
echo finished
