#!/usr/bin/env python3
"""Hovered items 錄製用的原理圖：帶超連結的文字、一般文字、導線、標籤、符號、圖紙、文字方塊。用法：hovgen.py <輸出目錄>。"""
import sys
_d = sys.argv[1]
_src = open('/rec/ctxdemo.py', encoding='utf-8').read().split("write('symbol'")[0]
exec(_src)

body = f'''\t(text "Link text" (exclude_from_sim no) (at 60.96 50.8 0) (effects (font (size 2.54 2.54)) (justify left bottom) (href "https://example.com")) (uuid "{U()}"))
\t(text "Plain text" (exclude_from_sim no) (at 60.96 66.04 0) (effects (font (size 2.54 2.54)) (justify left bottom)) (uuid "{U()}"))
\t(wire (pts (xy 60.96 76.2) (xy 101.6 76.2)) (stroke (width 0) (type default)) (uuid "{U()}"))
\t(label "NET_A" (at 60.96 86.36 0) (effects (font (size 2.54 2.54)) (justify left bottom)) (uuid "{U()}"))
\t(text_box "Box link" (exclude_from_sim no) (at 111.76 45.72 0) (size 25.4 10.16) (margins 0.9525 0.9525 0.9525 0.9525) (stroke (width 0) (type solid)) (fill (type none)) (effects (font (size 1.27 1.27)) (justify left top) (href "#1")) (uuid "{U()}"))
'''
body += symbol('Device:R', 'R1', '10k', 125.73, 91.44)
body += '''\t(sheet
\t\t(at 60.96 101.6)
\t\t(size 30.48 15.24)
\t\t(exclude_from_sim no)
\t\t(in_bom yes)
\t\t(on_board yes)
\t\t(dnp no)
\t\t(stroke (width 0.1524) (type solid))
\t\t(fill (color 0 0 0 0.0000))
\t\t(uuid "%s")
\t\t(property "Sheetname" "child" (at 60.96 100.89 0) (effects (font (size 1.27 1.27)) (justify left bottom)))
\t\t(property "Sheetfile" "child.kicad_sch" (at 60.96 117.58 0) (effects (font (size 1.27 1.27)) (justify left top)))
\t\t(instances (project "ctx" (path "/%s" (page "2"))))
\t)
''' % (U(), ROOT)
write('hov', body, libsym('Device', 'R'))
