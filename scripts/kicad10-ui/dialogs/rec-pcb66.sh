#!/bin/sh
# KiCad 10.0.8：Cleanup Tracks and Vias 的清單捲動（16-G2，rec-pcb65 clall 的清單只看得到前幾列）。
# routedemo `routed dirty`；七個 Actions 全勾、Build Changes，游標移到清單上用滾輪往下捲，每捲一次截圖。
# 執行方式：sh runrec.sh rec-pcb66.sh ["名稱 …"]
P=pcb66
. /t/pcbdraw-lib.sh
board() { PREP="python3 /rec/routedemo.py \"/tmp/cu/\$name\" $* >/dev/null"; }
opt() {
  line=$(grep "check box '$1'" "$DLGTXT" | head -1)
  case "$line" in *"[checked"*) cur=1 ;; *) cur=0 ;; esac
  [ "$cur" = "$2" ] && return 0
  set -- $(echo "$line" | sed 's/.*@\([0-9]*\),\([0-9]*\) .*/\1 \2/')
  dlgclick $(($1 + 8)) $(($2 + 10))
}
opts() {
  opt 'Refill zones before and after cleanup' "$1"; opt 'Delete tracks connecting different nets' "$2"; opt 'Delete redundant vias' "$3"
  opt 'Delete vias connected on only one layer' "$4"; opt 'Merge co-linear tracks' "$5"; opt 'Delete tracks unconnected at one end' "$6"
  opt 'Delete tracks fully inside pads' "$7"; opt 'Filter items by layer:' "$8"; opt 'Selected items only' "$9"
}
scroll() { set -- $(dlgpos 360 400); xdotool mousemove "$1" "$2"; sleep 0.4; for i in 1 2 3 4 5 6; do xdotool click 5 click 5; sleep 0.6; shot "$name-s$i"; done; }
board routed dirty
run clscroll "menu 'Tools/Cleanup Tracks & Vias...'; dlg clscroll-0; opts 0 1 1 1 1 1 1 0 0; dlg clscroll-set; dlgclick 640 528; dlg clscroll-list; scroll; key Escape"
# 只勾短路與懸空：看捲完的清單（懸空是一輪一輪刪的嗎）
run clsd "menu 'Tools/Cleanup Tracks & Vias...'; dlg clsd-0; opts 0 1 0 0 0 1 0 0 0; dlg clsd-set; dlgclick 640 528; dlg clsd-list; scroll; dlgclick 640 528; frame clsd-after"
run clreset "menu 'Tools/Cleanup Tracks & Vias...'; dlg clreset-0; opts 0 0 0 0 0 0 0 0 0; dlg clreset-set; key Escape"
echo finished
