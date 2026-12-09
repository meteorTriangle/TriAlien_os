#!/bin/sh
# KiCad 10.0.8 手動佈線（15-I）第二輪：滑鼠軌跡決定姿態（Use mouse path to set track posture，預設勾選）。
# 起點在空白處（不經過焊盤的 Optimize pad connections）與焊盤；軌跡先純直／純斜再轉向終點；點擊後的下一段沿用哪種姿態。
# 執行方式：sh runrec.sh rec-pcb53.sh ["名稱 …"]
P=pcb53
PREP='python3 /rec/routedemo.py "/tmp/cu/$name" >/dev/null'
. /t/pcbdraw-lib.sh
frame() { $M tree " — PCB Editor" "/out/$P-$1.txt" >/dev/null 2>&1; shot "$1"; }
glide() {
  awk -v a="$1" -v b="$2" -v c="$3" -v d="$4" 'BEGIN{for(i=1;i<=8;i++){x=a+(c-a)*i/8;y=b+(d-b)*i/8; printf "%d %d\n", 660+(x-100)*28.3+0.5, 312+(y-95)*28.3+0.5}}' |
    while read -r sx sy; do xdotool mousemove "$sx" "$sy"; sleep 0.25; done
  sleep 1
}
start() { move "$1" "$2"; xdotool key x; sleep 1.2; }

# 空白處起點、直線滑到終點（26.6°）
run f1 'start 96 106; glide 96 106 104 110; frame f1-end; dclick 104 110; key Escape'
# 空白處起點、先純斜 3 mm 再到同一終點
run f2 'start 96 106; glide 96 106 99 109; glide 99 109 104 110; frame f2-end; dclick 104 110; key Escape'
# 空白處起點、先純水平 3 mm 再到同一終點
run f3 'start 96 106; glide 96 106 99 106; glide 99 106 104 110; frame f3-end; dclick 104 110; key Escape'
# 空白處起點、先往下 2 mm（垂直）再到終點
run f4 'start 96 106; glide 96 106 96 108; glide 96 108 104 110; frame f4-end; dclick 104 110; key Escape'
# 空白處起點、直線 40°（接近斜）
run f5 'start 96 104; glide 96 104 103 110; frame f5-end; dclick 103 110; key Escape'
# 點擊後的下一段：先一段斜的（點擊固定），再直線滑到右上
run c1 'start 96 103; glide 96 103 100 107; click 100 107; glide 100 107 108 105; frame c1-end; dclick 108 105; key Escape'
# 同上，但下一段先純水平 3 mm
run c2 'start 96 103; glide 96 103 100 107; click 100 107; glide 100 107 103 107; glide 103 107 108 105; frame c2-end; dclick 108 105; key Escape'
# 同上，但前一段是水平（點擊固定），再直線滑到右下
run c3 'start 96 103; glide 96 103 100 103; click 100 103; glide 100 103 108 107; frame c3-end; dclick 108 107; key Escape'
# 焊盤起點、先純斜再到終點
run p1 'start 93 100; glide 93 100 96 103; glide 96 103 104 104; frame p1-end; dclick 104 104; key Escape'
# 焊盤起點、先往上再到終點（往上經過 U1.3）
run p2 'start 93 100; glide 93 100 93 101.5; glide 93 101.5 104 104; frame p2-end; dclick 104 104; key Escape'
# 走線中按 PgDn 換層（不加過孔？）與過孔放大
run lay 'start 96 106; glide 96 106 100 106; key Next; frame lay-pgdn; glide 100 106 104 108; frame lay-moved; dclick 104 108; key Escape'
echo finished
