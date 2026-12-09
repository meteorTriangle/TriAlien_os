#!/bin/sh
# KiCad 10.0.8 設計區塊（15-H3b）第七輪：兩個物件（P1 與微孔）的區塊放置錨點、Apply Design Block Layout、
# 有選取時區塊右鍵的 Update Design Block from Selection／Board、Hide Library Tree、開檔時的 Error 對話框。
# 以下是第六輪的說明：：多物件區塊 blk2（整塊板子，含 blk1 群組）放置的錨點、群組與 lib_id、Keep annotations／Place as group 的作用，
# 放置出來的群組的右鍵選單與 Save to／Place Linked Design Block；區塊右鍵的 Properties…／Update Design Block from Board／Delete Design Block，
# 函式庫右鍵的 Pin Library／New Library…／Hide Library Tree。區塊庫用 rec-pcb41 存下的 TestBlocks（blk1、blk2）。
# 以下是第五輪的說明（rec-pcb40：面板開著時框選起點落在左側工具列；改成面板還沒開時框選 P1，再開面板存檔；放置位置改在 (97, 92.5) 的空白處）：Design Blocks 面板的樣子與控制項、函式庫與區塊的右鍵選單、
# Manage Design Block Libraries 對話框、Save Selection／Save Board as Design Block 的對話框與寫出的檔案、
# 放置設計區塊後的板子，以及放置出來的群組的右鍵選單（Place／Save to Linked Design Block）。
# 板子是 pcbdemo.py 的 closeup 板；全域的 design-block-lib-table 先放一個空的函式庫 TestBlocks（/tmp/blocks/TestBlocks.kicad_blocks）。
# 執行方式：sh runrec.sh rec-pcb37.sh ["名稱 …"]
P=pcb43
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


# 板座標（面板沒開）：at()；面板開著：pat()
boxsel0() {
  set -- $(at "$1" "$2") $(at "$3" "$4")
  xdotool mousemove "$1" "$2"; sleep 0.4; xdotool mousedown 1; sleep 0.3
  xdotool mousemove $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 )); sleep 0.3
  xdotool mousemove "$3" "$4"; sleep 0.5; xdotool mouseup 1; sleep 1.5
}
# 兩個物件的區塊：框選 P1，Shift 框選微孔 (107, 95)，存成 blk3；再放到 (100, 100)
if want anchor; then
  resetblocks; openpcb
  click 92 92; xdotool key Escape; sleep 0.5
  boxsel0 93.6 103.6 96.4 107.4
  xdotool keydown shift; boxsel0 106.5 94.5 107.5 95.5; xdotool keyup shift; sleep 1
  frame anchor-sel
  menu "View/Panels/Design Blocks"; sleep 3
  search blk; frame anchor-panel
  rclick $RX $ROW1; popup "PCB design block library ctx (2 items)" ctx-anchor-lib "選 P1 與微孔後，搜尋 blk 的函式庫列"
  if $M popupdo "Save Selection as Design Block..." >&2; then
    sleep 3
    if dlg anchor-dlg; then
      $M settext "$T" "Name:" blk3 >&2
      $M press "$T" OK >&2 || xdotool key Return; sleep 4
      dlg anchor-dlg2 && { shot anchor-dlg2; nodialogs anchor-dlg2; }
    fi
  else echo "anchor：沒有 Save Selection" >&2; xdotool key Escape; fi
  blocks anchor
  savepcb anchor-saved
  xdotool key Escape; sleep 0.5
  search blk3; frame anchor-found
  rclick $RX $ROW2
  if $M popupdo "Place Design Block" >&2; then
    sleep 3
    set -- $(pat 100 100); xdotool mousemove $(($1 - 30)) $(($2 - 30)); sleep 0.5; xdotool mousemove "$1" "$2"; sleep 1.5
    frame anchor-moving
    xdotool click 1; sleep 3
    dlg anchor-after && nodialogs anchor-after
  else echo "anchor：沒有 Place Design Block" >&2; xdotool key Escape; fi
  frame anchor-done
  savepcb anchor
  pkill -9 pcbnew; sleep 2
fi

# Apply Design Block Layout：rec-pcb42 placemulti 的板子只留 blk2 群組（在原位置 +7, +2.5；板框也跟著移，Home 後的縮放與原板相同，
# 所以板座標 (X, Y) 用 at(X − 7, Y − 2.5)），再把群組裡 P1 的複本從 (102, 108.5) 改到 (104, 110) 轉 90°
grpkeep() { python3 - "$1" "$2" <<'EOF'
import re, sys
t = open(sys.argv[1]).read()
parts = re.split(r'(?m)^(?=\t\()', t)
uid = lambda s: (re.search(r'\(uuid "([^"]*)"\)', s) or [None, None])[1]
groups = {uid(p): p for p in parts if p.startswith('\t(group ')}
top = [u for u, g in groups.items() if ('(lib_id "%s")' % sys.argv[2]) in g][0]
keep, todo = set(), [top]
while todo:
    u = todo.pop(); keep.add(u)
    if u in groups: todo += re.findall(r'"([0-9a-f-]{36})"', groups[u].split('(members', 1)[1])
HEAD = ('\t(version', '\t(generator', '\t(general', '\t(paper', '\t(layers', '\t(setup', '\t(title_block', '\t(embedded_fonts', '\t(property')
out = [p for i, p in enumerate(parts) if i == 0 or p.startswith(HEAD) or uid(p) in keep]
sys.stdout.write(''.join(out))
EOF
}
pa() { at "$(awk -v x="$1" 'BEGIN{print x - 7}')" "$(awk -v y="$2" 'BEGIN{print y - 2.5}')"; }
if want apply; then
  resetblocks
  grpkeep /out/pcb42-placemulti.kicad_pcb TestBlocks:blk2 | sed 's/^\t\t(at 102 108.5)$/\t\t(at 104 110 90)/' > "$D/closeup.kicad_pcb"
  grep -c "(at 104 110 90)" "$D/closeup.kicad_pcb" >&2
  cp "$D/closeup.kicad_pcb" "/out/$P-apply-before.kicad_pcb"
  openpcb
  set -- $(pa 109.5 94); xdotool mousemove "$1" "$2"; sleep 0.4; xdotool click 1; sleep 1; frame apply-sel
  set -- $(pa 109.5 94); rclick "$1" "$2"; popup "PCB ctx linked group (moved member)" ctx-apply "blk2 群組裡的 P1 被移開之後，點選群組"
  set -- $(pa 109.5 94); rclick "$1" "$2"
  if $M popupdo "Apply Design Block Layout" >&2; then
    sleep 3
    if dlg apply-dlg; then $M press "$T" OK >&2 || $M press "$T" Yes >&2 || $M press "$T" Apply >&2 || xdotool key Return; sleep 3; dlg apply-after && { shot apply-after; nodialogs apply-after; }; fi
  else echo "apply：沒有 Apply Design Block Layout" >&2; xdotool key Escape; fi
  frame apply-done
  savepcb apply
  pkill -9 pcbnew; sleep 2
fi

# 有選取時的區塊右鍵：Update Design Block from Selection，接著 Update Design Block from Board
if want update; then
  resetblocks; openpcb
  click 92 92; xdotool key Escape; sleep 0.5
  menu "View/Panels/Design Blocks"; sleep 3
  search blk1; frame upd-nosel
  rclick $RX $ROW2; popup "PCB design block ctx (no selection)" ctx-block-nosel "沒有選取時，面板裡的區塊 blk1"; xdotool key Escape; sleep 1
  pclick 102.5 91.5; frame upd-sel
  search blk1
  rclick $RX $ROW2; popup "PCB design block ctx (selection)" ctx-block-sel "選取板面文字 CLOSEUP 之後，面板裡的區塊 blk1"; xdotool key Escape; sleep 1
  rclick $RX $ROW2
  if $M popupdo "Update Design Block from Selection" >&2; then
    sleep 3
    if dlg updsel-dlg; then $M press "$T" Yes >&2 || $M press "$T" OK >&2 || $M press "$T" Overwrite >&2 || xdotool key Return; sleep 3; dlg updsel-after && { shot updsel-after; nodialogs updsel-after; }; fi
  else echo "update：沒有 Update Design Block from Selection" >&2; xdotool key Escape; fi
  frame updsel-done; blocks updsel
  savepcb updsel
  xdotool key Escape; sleep 0.5
  search blk2
  rclick $RX $ROW2
  if $M popupdo "Update Design Block from Board" >&2; then
    sleep 3
    if dlg updboard-dlg; then $M press "$T" Yes >&2 || $M press "$T" OK >&2 || $M press "$T" Overwrite >&2 || xdotool key Return; sleep 3; dlg updboard-after && { shot updboard-after; nodialogs updboard-after; }; fi
  else echo "update：沒有 Update Design Block from Board" >&2; xdotool key Escape; fi
  frame updboard-done; blocks updboard
  pkill -9 pcbnew; sleep 2
fi

# Hide Library Tree：函式庫右鍵 › Hide Library Tree；之後在面板上按右鍵、再用 View 選單看
if want hide; then
  resetblocks; openpanel
  frame hide-start
  rclick $RX $ROW2; popup "PCB design block library ctx (hide)" ctx-hide-lib "函式庫 TestBlocks"
  if $M popupdo "Hide Library Tree" >&2; then sleep 2; else echo "沒有 Hide Library Tree" >&2; xdotool key Escape; sleep 1; fi
  frame hidden
  rclick 1250 400; popup "PCB design block panel ctx (tree hidden)" ctx-hidden "Hide Library Tree 之後在面板上按右鍵"; shot ctx-hidden; xdotool key Escape; sleep 1
  rclick 1250 650; popup "PCB design block preview ctx (tree hidden)" ctx-hidden-preview "Hide Library Tree 之後在預覽上按右鍵"; xdotool key Escape; sleep 1
  cp "$CFG/pcbnew.json" "/out/$P-hidden-pcbnew.json" 2>/dev/null
  pkill -9 pcbnew; sleep 2
  openpcb; frame hide-reopen
  menu "View/Panels/Design Blocks"; sleep 3; frame hide-reopen-panel
  pkill -9 pcbnew; sleep 2
fi
echo finished
