#!/usr/bin/env python3
"""Drag net collisions 錄製用的原理圖：兩個電阻各接不同名稱的網路，拖曳 R1 使腳位落在 R2 的腳位上。用法：draggen.py <輸出目錄>。"""
import sys
_d = sys.argv[1]
_src = open('/rec/ctxdemo.py', encoding='utf-8').read().split("write('symbol'")[0]
exec(_src)


def wire(x1, y1, x2, y2):
    return f'\t(wire (pts (xy {x1} {y1}) (xy {x2} {y2})) (stroke (width 0) (type default)) (uuid "{U()}"))\n'


def label(name, x, y):
    return f'\t(label "{name}" (at {x} {y} 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "{U()}")\n\t)\n'


body = ''
body += symbol('Device:R', 'R1', '10k', 80.01, 100.33)
body += symbol('Device:R', 'R2', '1k', 130.81, 100.33)
body += wire(80.01, 96.52, 80.01, 88.9) + label('NET_A', 80.01, 88.9)
body += wire(80.01, 104.14, 80.01, 114.3) + label('NET_B', 80.01, 114.3)
body += wire(130.81, 96.52, 130.81, 88.9) + label('NET_C', 130.81, 88.9)
body += wire(130.81, 104.14, 130.81, 114.3) + label('NET_D', 130.81, 114.3)
write('drg', body, libsym('Device', 'R'))
