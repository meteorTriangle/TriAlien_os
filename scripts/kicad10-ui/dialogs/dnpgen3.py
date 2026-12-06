#!/usr/bin/env python3
"""DNP 標記（圖紙）：不同大小的圖紙設為 DNP。用法：dnpgen3.py <輸出目錄>。"""
import sys
_d = sys.argv[1]
_src = open('/rec/ctxdemo.py', encoding='utf-8').read().split("write('symbol'")[0]
exec(_src)

for name, w, h in (('s1', 20.32, 10.16), ('s2', 60.96, 20.32), ('s3', 25.4, 50.8)):
    write('dnpsheet_' + name, f'''\t(sheet
\t\t(at 80.01 80.01)
\t\t(size {w} {h})
\t\t(exclude_from_sim no)
\t\t(in_bom yes)
\t\t(on_board yes)
\t\t(dnp yes)
\t\t(stroke (width 0.1524) (type solid))
\t\t(fill (color 0 0 0 0.0000))
\t\t(uuid "{U()}")
\t\t(property "Sheetname" "child" (at 80.01 79.3 0) (effects (font (size 1.27 1.27)) (justify left bottom)))
\t\t(property "Sheetfile" "child.kicad_sch" (at 80.01 {80.01 + h + 0.7} 0) (effects (font (size 1.27 1.27)) (justify left top)))
\t\t(instances (project "ctx" (path "/{ROOT}" (page "2"))))
\t)
''')
