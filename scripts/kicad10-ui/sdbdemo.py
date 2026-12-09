#!/usr/bin/env python3
"""原理圖設計區塊（13B）錄製用的小專案：src＝R1、R2、一條線與標籤 NET_A；dst＝只有一條線的空白圖；
dst2＝另一個根 uuid、已有 R1（測放置時的編號衝突與 Keep annotations，rec-sdb2）。

用法：sdbdemo.py <輸出目錄>（產生 <輸出目錄>/{src,dst,dst2}/<名稱>.kicad_sch）
"""
import os
import sys

# 借用 ctxdemo 的產生函式（只執行到第一個 write 之前）
_src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ctxdemo.py'), encoding='utf-8').read()
exec(_src.split("\nwrite('symbol'")[0])  # noqa: S102


def wire(x1, y1, x2, y2):
    return f'\t(wire (pts (xy {x1} {y1}) (xy {x2} {y2})) (stroke (width 0) (type default)) (uuid "{U()}"))\n'


out = sys.argv[1]
body = (
    symbol('Device:R', 'R1', '10k', 100.33, 100.33)
    + symbol('Device:R', 'R2', '4k7', 120.65, 100.33)
    + wire(100.33, 104.14, 120.65, 104.14)
    + f'\t(label "NET_A" (at 107.95 104.14 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "{U()}"))\n'
)
sys.argv[1] = out
write('src', body, libsym('Device', 'R'))
write('dst', wire(60.96, 60.96, 81.28, 60.96))
# dst2：換一個根 uuid（symbol() 的實例路徑用當時的 ROOT），已有 R1
ROOT = U()
write('dst2', symbol('Device:R', 'R1', '1k', 60.96, 80.01) + wire(60.96, 60.96, 81.28, 60.96), libsym('Device', 'R'))
