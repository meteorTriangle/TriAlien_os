#!/bin/sh
# KiCad 10.0.8 設計區塊（15-H3b）第六輪：多物件區塊 blk2（整塊板子，含 blk1 群組）放置的錨點、群組與 lib_id、Keep annotations／Place as group 的作用，
# 放置出來的群組的右鍵選單與 Save to／Place Linked Design Block；區塊右鍵的 Properties…／Update Design Block from Board／Delete Design Block，
# 函式庫右鍵的 Pin Library／New Library…／Hide Library Tree。區塊庫用 rec-pcb41 存下的 TestBlocks（blk1、blk2）。
# 以下是第五輪的說明（rec-pcb40：面板開著時框選起點落在左側工具列；改成面板還沒開時框選 P1，再開面板存檔；放置位置改在 (97, 92.5) 的空白處）：Design Blocks 面板的樣子與控制項、函式庫與區塊的右鍵選單、
# Manage Design Block Libraries 對話框、Save Selection／Save Board as Design Block 的對話框與寫出的檔案、
# 放置設計區塊後的板子，以及放置出來的群組的右鍵選單（Place／Save to Linked Design Block）。
# 板子是 pcbdemo.py 的 closeup 板；全域的 design-block-lib-table 先放一個空的函式庫 TestBlocks（/tmp/blocks/TestBlocks.kicad_blocks）。
# 執行方式：sh runrec.sh rec-pcb37.sh ["名稱 …"]
P=pcb42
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


# 面板的列（rec-pcb37 panel：Item 樹 @1100,173，列高 23；第 1 列 -- Recently Used --、第 2 列 TestBlocks）
ROW1=210; ROW2=235; ROW3=258; ROW4=281; RX=1160
row() { xdotool mousemove $RX "$1"; sleep 0.4; xdotool click 1; sleep 1; }
openpanel() { openpcb; menu "View/Panels/Design Blocks"; sleep 3; }


# 面板打開時畫布變窄：板座標 (X, Y) 在螢幕上是 (505 + (X − 100)·28.3, 312 + (Y − 95)·28.3)（rec-pcb38 place-moving 的狀態列）
pat() { awk -v x="$1" -v y="$2" 'BEGIN{printf "%d %d", 505 + (x - 100) * 28.3 + 0.5, 312 + (y - 95) * 28.3 + 0.5}'; }
pclick() { set -- $(pat "$1" "$2"); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1; }
expand() { xdotool mousemove 1110 $ROW2; sleep 0.4; xdotool click 1; sleep 1.5; }

boxsel() {
  set -- $(pat "$1" "$2") $(pat "$3" "$4")
  xdotool mousemove "$1" "$2"; sleep 0.4; xdotool mousedown 1; sleep 0.3
  xdotool mousemove $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 )); sleep 0.3
  xdotool mousemove "$3" "$4"; sleep 0.5; xdotool mouseup 1; sleep 1.5
}
focuscanvas() { pclick 99.5 92; xdotool key Escape; sleep 0.5; }
# 面板搜尋：清掉再輸入；符合的區塊會被選取（rec-pcb39 filter：TestBlocks 展開、blk2 在第 2 列）
search() { xdotool mousemove 1180 154; sleep 0.3; xdotool click 1; sleep 0.3; xdotool key ctrl+a BackSpace; sleep 0.3; xdotool type --delay 100 "$1"; sleep 2; }
saveblock() {
  row $ROW2
  rclick $RX $ROW2; popup "PCB design block library ctx" "ctx-$3" "$3"
  if $M popupdo "$1" >&2; then
    sleep 3
    if dlg "$3-dlg"; then
      $M settext "$T" "Name:" "$2" >&2; $M settext "$T" "Keywords:" "kw1 kw2" >&2
      dlgclick 240 365; xdotool type --delay 60 "Block $2"; sleep 1
      shot "$3-typed"; $M tree "$T" "/out/$P-$3-typed.txt" >/dev/null 2>&1
      $M press "$T" OK >&2 || xdotool key Return; sleep 4
      dlg "$3-after" && { shot "$3-after"; nodialogs "$3"; }
    fi
  else echo "$3：沒有 $1" >&2; xdotool key Escape; fi
  frame "$3-done"
  blocks "$3"
}


# 每段開始前把區塊庫還原成 rec-pcb41 存下的樣子，板子也還原
resetblocks() { rm -rf /tmp/blocks; mkdir -p /tmp/blocks; cp -r /out/pcb41-saveboard-blocks/TestBlocks.kicad_blocks /tmp/blocks/; cp "/out/$P-orig.kicad_pcb" "$D/closeup.kicad_pcb"; }
# 存下的板子裡 lib_id 是 $2 的群組的第一個成員的 (at …)／(start …)
grpat() { python3 - "$1" "$2" <<'EOF'
import re, sys
t = open(sys.argv[1]).read()
items = re.split(r'\n\t\(', t)
mem = None
for it in items:
    if it.startswith('group') and ('(lib_id "%s")' % sys.argv[2]) in it:
        mem = re.findall(r'"([0-9a-f-]{36})"', it.split('(members', 1)[1])
        break
if not mem: sys.exit(1)
for it in items:
    if it.startswith('footprint') or it.startswith('via'):
        u = re.search(r'\(uuid "([^"]*)"\)', it)
        if u and u.group(1) in mem:
            a = re.search(r'\((?:at|start) ([-0-9.]+) ([-0-9.]+)', it)
            print(a.group(1), a.group(2)); break
EOF
}

# 放置 blk2：搜尋選到（TestBlocks 展開、blk2 在第 2 列）後右鍵 › Place Design Block，游標從左上移到 (97, 92.5) 點下去
placeb() {
  name=$1
  resetblocks; openpanel
  search blk2; frame $name-found
  eval "${2:-}"
  rclick $RX $ROW2
  if ! $M popupdo "Place Design Block" >&2; then echo "$name：右鍵沒有 Place Design Block" >&2; xdotool key Escape; fi
  sleep 3
  dlg $name-dlg && { $M press "$T" OK >&2 || xdotool key Return; sleep 3; }
  set -- $(pat 97 92.5); xdotool mousemove $(($1 - 30)) $(($2 - 30)); sleep 0.5; xdotool mousemove "$1" "$2"; sleep 1.5
  frame $name-moving
  xdotool click 1; sleep 3
  dlg $name-after && nodialogs $name-after
  frame $name-done
  savepcb $name
}
if want placemulti; then
  placeb placemulti
  xdotool key Escape; sleep 0.5
  if xy=$(grpat "/out/$P-placemulti.kicad_pcb" "TestBlocks:blk2"); then
    echo "placemulti：群組成員在 $xy" >&2
    set -- $xy; GX=$1; GY=$2
    pclick $GX $GY; frame placedgrp-sel
    set -- $(pat $GX $GY); rclick "$1" "$2"; popup "PCB ctx placed design block group" ctx-placedgrp "放置 blk2 之後，點選放好的群組"; shot ctx-placedgrp; xdotool key Escape; sleep 1
    # 群組往右移 3 mm 之後 Save to Linked Design Block
    pclick $GX $GY; key shift+m; dlg placedgrp-mx && { $M settext "$T" "Move X:" 3 >&2; $M press "$T" OK >&2; sleep 2; nodialogs mx; }
    GX=$(awk -v x=$GX 'BEGIN{print x + 3}')
    set -- $(pat $GX $GY); rclick "$1" "$2"
    if $M popupdo "Save to Linked Design Block" >&2; then sleep 3; dlg savelinked-dlg && { shot savelinked-dlg; $M press "$T" OK >&2 || $M press "$T" Overwrite >&2 || $M press "$T" Yes >&2 || xdotool key Return; sleep 3; dlg savelinked-after && nodialogs savelinked; }; else echo "沒有 Save to Linked Design Block" >&2; xdotool key Escape; fi
    frame savelinked-done
    blocks savelinked
    set -- $(pat $GX $GY); rclick "$1" "$2"
    if $M popupdo "Place Linked Design Block" >&2; then sleep 3; dlg placelinked-dlg && { $M press "$T" OK >&2 || xdotool key Return; sleep 3; }; set -- $(pat 99.5 99); xdotool mousemove "$1" "$2"; sleep 1.5; frame placelinked-moving; xdotool click 1; sleep 3; dlg placelinked-after && nodialogs placelinked; else echo "沒有 Place Linked Design Block" >&2; xdotool key Escape; fi
    frame placelinked-done
    savepcb placelinked
  else echo "placemulti：找不到 lib_id TestBlocks:blk2 的群組" >&2; fi
  pkill -9 pcbnew; sleep 2
fi
if want placemultinogrp; then
  placeb placemultinogrp 'xdotool mousemove 1112 807; sleep 0.4; xdotool click 1; sleep 1'
  pkill -9 pcbnew; sleep 2
fi
if want placemultikeep; then
  placeb placemultikeep 'xdotool mousemove 1112 830; sleep 0.4; xdotool click 1; sleep 1'
  pkill -9 pcbnew; sleep 2
fi

# 區塊右鍵：Properties…（加一個欄位、改 Keywords 後 OK）、Update Design Block from Board、Delete Design Block
blockcmd() { rclick $RX $ROW2; if $M popupdo "$1" >&2; then sleep 3; else echo "沒有 $1" >&2; xdotool key Escape; sleep 1; return 1; fi; }
if want blockctx; then
  resetblocks; openpanel
  search blk1; frame bctx-found
  if blockcmd "Properties…"; then
    if dlg bprops; then
      $M tree "$T" "/out/$P-bprops-dlg.txt" >/dev/null 2>&1
      $M settext "$T" "Keywords:" "kw1 kw3" >&2
      dlgclick 29 244; sleep 1.5
      shot bprops-added; $M tree "$T" "/out/$P-bprops-added.txt" >/dev/null 2>&1
      xdotool type --delay 80 "F1"; xdotool key Tab; sleep 0.5; xdotool type --delay 80 "V1"; xdotool key Tab; sleep 1
      shot bprops-typed; $M tree "$T" "/out/$P-bprops-typed.txt" >/dev/null 2>&1
      $M press "$T" OK >&2 || xdotool key Return; sleep 3
      dlg bprops-after && { shot bprops-after; nodialogs bprops-after; }
    fi
  fi
  frame bprops-done; blocks bprops
  # 沒有選取任何東西時 Update Design Block from Board
  focuscanvas; search blk1
  if blockcmd "Update Design Block from Board"; then
    dlg bupdate-dlg && { shot bupdate-dlg; $M press "$T" OK >&2 || $M press "$T" Yes >&2 || $M press "$T" Overwrite >&2 || xdotool key Return; sleep 3; dlg bupdate-after && { shot bupdate-after; nodialogs bupdate-after; }; }
  fi
  frame bupdate-done; blocks bupdate
  search blk2
  if blockcmd "Delete Design Block"; then
    dlg bdelete-dlg && { shot bdelete-dlg; $M press "$T" Delete >&2 || $M press "$T" Yes >&2 || $M press "$T" OK >&2 || xdotool key Return; sleep 3; dlg bdelete-after && { shot bdelete-after; nodialogs bdelete-after; }; }
  fi
  frame bdelete-done; blocks bdelete
  pkill -9 pcbnew; sleep 2
fi

# 函式庫右鍵：Pin Library、再右鍵看選單、New Library…（看對話框後取消）、Hide Library Tree
if want libctx; then
  resetblocks; openpanel
  frame lctx-start
  rclick $RX $ROW2; if $M popupdo "Pin Library" >&2; then sleep 2; else echo "沒有 Pin Library" >&2; xdotool key Escape; sleep 1; fi
  frame lpinned
  cp "$CFG/pcbnew.json" "/out/$P-lpinned-pcbnew.json" 2>/dev/null; cp "$CFG/kicad_common.json" "/out/$P-lpinned-common.json" 2>/dev/null
  grep -rl "TestBlocks" "$CFG" > "/out/$P-lpinned-grep.txt" 2>&1
  rclick $RX $ROW2; popup "PCB design block ctx (pinned lib)" ctx-lib-pinned "Pin Library 之後的函式庫"; xdotool key Escape; sleep 1
  rclick $RX $ROW1; popup "PCB design block ctx (row 1 after pin)" ctx-row1-pinned "Pin Library 之後的第 1 列"; xdotool key Escape; sleep 1
  rclick $RX $ROW2; if $M popupdo "New Library…" >&2; then sleep 3; dlg lnewlib && { shot lnewlib; $M press "$T" Cancel >&2 || xdotool key Escape; sleep 2; nodialogs lnewlib; }; else echo "沒有 New Library…" >&2; xdotool key Escape; sleep 1; fi
  frame lnewlib-done
  rclick $RX $ROW2; if $M popupdo "Hide Library Tree" >&2; then sleep 2; else echo "沒有 Hide Library Tree" >&2; xdotool key Escape; sleep 1; fi
  frame lhidden
  rclick 1200 300; popup "PCB design block panel ctx (tree hidden)" ctx-hidden "Hide Library Tree 之後在面板上按右鍵"; shot ctx-hidden; xdotool key Escape; sleep 1
  pkill -9 pcbnew; sleep 2
fi
echo finished
