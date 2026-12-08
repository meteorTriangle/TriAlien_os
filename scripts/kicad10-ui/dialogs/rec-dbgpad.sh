#!/bin/sh
# 除錯：rec-fppad3.sh 的雙擊焊盤一直開出 Footprint Properties——雙擊前後各截一張圖，並記錄滑鼠位置。
. /t/fpedit-lib.sh
sed -n '/^cat > \/tmp\/T.fp/,/^FP$/p' /t/rec-fppad3.sh | sed '1d;$d' > /tmp/T.fp
waitdlg() { for _ in $(seq 20); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
run dbg 'import -window root /out/dbg-0.png; echo "pad1 at $(at -4 0)" >&2; click -4 0; sleep 1; import -window root /out/dbg-1.png; dclick -4 0; sleep 3; import -window root /out/dbg-2.png; $M list >&2; xdotool key Escape; sleep 1'
echo finished >&2
