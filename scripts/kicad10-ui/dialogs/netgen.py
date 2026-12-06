#!/usr/bin/env python3
"""產生 Net Navigator 錄製用的原理圖（有命名網路、全域標籤、電源符號、未命名網路）。用法：netgen.py <輸出目錄>。"""
import sys
_d = sys.argv[1]
_src = open('/rec/ctxdemo.py', encoding='utf-8').read().split("write('symbol'")[0]
exec(_src)


def wire(x1, y1, x2, y2):
    return f'\t(wire (pts (xy {x1} {y1}) (xy {x2} {y2})) (stroke (width 0) (type default)) (uuid "{U()}"))\n'


def label(name, x, y):
    return f'\t(label "{name}" (at {x} {y} 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "{U()}")\n\t)\n'


def glabel(name, x, y):
    return f'\t(global_label "{name}" (shape input) (at {x} {y} 0) (effects (font (size 1.27 1.27)) (justify right)) (uuid "{U()}")\n\t)\n'


body = ''
body += symbol('Device:R', 'R1', '10k', 80.01, 100.33)
body += symbol('Device:R', 'R2', '1k', 110.49, 100.33)
body += symbol('Device:R', 'R3', '4k7', 140.97, 100.33)
body += symbol('power:GND', '#PWR01', 'GND', 110.49, 118.11, hide=True)
# R1：上端 NET_A，下端 NET_B；R2：上端 NET_A（同名相連），下端接 GND；R3：上端沒有名稱，下端全域標籤 GNET
body += wire(80.01, 96.52, 80.01, 88.9) + label('NET_A', 80.01, 88.9)
body += wire(80.01, 104.14, 80.01, 114.3) + label('NET_B', 80.01, 114.3)
body += wire(110.49, 96.52, 110.49, 88.9) + label('NET_A', 110.49, 88.9)
body += wire(110.49, 104.14, 110.49, 118.11)
body += wire(140.97, 96.52, 140.97, 88.9)
body += wire(140.97, 104.14, 140.97, 114.3) + glabel('GNET', 140.97, 114.3)
libs = libsym('Device', 'R') + '\n' + libsym('power', 'GND')
sys.argv[1] = _d
write('nets', body, libs)

# 第二個示範檔：只有許多命名網路（每個一條導線＋標籤），用來看 Net Navigator 的排序
body = ''
names = ['B', 'a', 'C', 'VCC', 'GND', 'D10', 'D2', 'D1', '+5V', '-5V', 'Net-1', 'net_2', '3V3']
y = 20.32
for n in names:
    body += wire(30.48, y, 50.8, y) + label(n, 30.48, y)
    y += 10.16
body += wire(80.01, 20.32, 100.33, 20.32) + glabel('Zed', 80.01, 20.32)
body += wire(80.01, 30.48, 100.33, 30.48) + glabel('alpha', 80.01, 30.48)
write('nets2', body, '')

# 第三個示範檔：根頁面加一張子頁面（Sub），兩頁各有同名全域標籤 GL，子頁面有電阻 R9 接 GL 與 LOCAL
root = wire(60.96, 40.64, 91.44, 40.64) + glabel('GL', 60.96, 40.64)
root += wire(60.96, 60.96, 91.44, 60.96) + label('ROOTONLY', 60.96, 60.96)
root += f'''\t(sheet
\t\t(at 120.65 30.48)
\t\t(size 30.48 20.32)
\t\t(exclude_from_sim no)
\t\t(in_bom yes)
\t\t(on_board yes)
\t\t(dnp no)
\t\t(stroke (width 0.1524) (type solid))
\t\t(fill (color 0 0 0 0.0000))
\t\t(uuid "{U()}")
\t\t(property "Sheetname" "Sub" (at 120.65 29.77 0) (effects (font (size 1.27 1.27)) (justify left bottom)))
\t\t(property "Sheetfile" "sub.kicad_sch" (at 120.65 51.43 0) (effects (font (size 1.27 1.27)) (justify left top)))
\t\t(instances (project "ctx" (path "/{ROOT}" (page "2"))))
\t)
'''
write('nets3', root, '')
# 子頁面 sub.kicad_sch：R9 的上端接全域標籤 GL，下端接區域標籤 LOCAL；符號實例路徑要含子頁面的 uuid（sheet 節點的 uuid）
import re as _re
_sheet_uuid = _re.search(r'\(uuid "([0-9a-f-]{36})"\)\n\t\t\(property "Sheetname"', root).group(1)
_c = symbol('Device:R', 'R9', '2k', 80.01, 100.33).replace(f'(path "/{ROOT}"', f'(path "/{ROOT}/{_sheet_uuid}"')
_c += wire(80.01, 96.52, 80.01, 88.9) + glabel('GL', 80.01, 88.9)
_c += wire(80.01, 104.14, 80.01, 114.3) + label('LOCAL', 80.01, 114.3)
import os as _os
open(_os.path.join(_d, 'nets3', 'sub.kicad_sch'), 'w', encoding='utf-8').write(sch(_c, libsym('Device', 'R')))

# 第四個示範檔：圖紙腳位＋子頁面的階層標籤、方向標籤（netclass flag）、匯流排標籤
_su = U()
_r = wire(91.44, 40.64, 120.65, 40.64) + label('ROOTW', 91.44, 40.64)
_r += f'''\t(sheet
\t\t(at 120.65 30.48)
\t\t(size 30.48 20.32)
\t\t(exclude_from_sim no)
\t\t(in_bom yes)
\t\t(on_board yes)
\t\t(dnp no)
\t\t(stroke (width 0.1524) (type solid))
\t\t(fill (color 0 0 0 0.0000))
\t\t(uuid "{_su}")
\t\t(property "Sheetname" "Sub2" (at 120.65 29.77 0) (effects (font (size 1.27 1.27)) (justify left bottom)))
\t\t(property "Sheetfile" "sub2.kicad_sch" (at 120.65 51.43 0) (effects (font (size 1.27 1.27)) (justify left top)))
\t\t(pin "HP" input (at 120.65 40.64 180) (uuid "{U()}") (effects (font (size 1.27 1.27)) (justify left)))
\t\t(instances (project "ctx" (path "/{ROOT}" (page "2"))))
\t)
'''
_r += f'''\t(netclass_flag "" (length 2.54) (shape round) (at 91.44 40.64 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "{U()}")
\t\t(property "Netclass" "Fast" (at 92.71 38.1 0) (effects (font (size 1.27 1.27) italic) (justify left) (hide yes)))
\t)
'''
_r += f'\t(bus (pts (xy 60.96 80.01) (xy 91.44 80.01)) (stroke (width 0) (type default)) (uuid "{U()}"))\n' + label('D[0..3]', 60.96, 80.01)
write('nets4', _r, '')
_c = symbol('Device:R', 'R8', '3k', 80.01, 100.33).replace(f'(path "/{ROOT}"', f'(path "/{ROOT}/{_su}"')
_c += wire(80.01, 96.52, 80.01, 88.9)
_c += f'\t(hierarchical_label "HP" (shape input) (at 80.01 88.9 90) (effects (font (size 1.27 1.27)) (justify left)) (uuid "{U()}")\n\t)\n'
open(_os.path.join(_d, 'nets4', 'sub2.kicad_sch'), 'w', encoding='utf-8').write(sch(_c, libsym('Device', 'R')))
