#!/usr/bin/env python3
"""產生含一個 3 欄 × 3 列表格的原理圖（KiCad 10 的 table 節點格式取自 draw.kicad_sch），印到標準輸出。
用法：tablegen.py [欄數] [列數]。表格左上角在 (50.8, 50.8) mm，欄寬 22.86、列高 5.08，格子內容 r<列>c<欄>。"""
import sys, uuid
cols = int(sys.argv[1]) if len(sys.argv) > 1 else 3
rows = int(sys.argv[2]) if len(sys.argv) > 2 else 3
w, h, x0, y0 = 22.86, 5.08, 50.8, 50.8
cells = []
for r in range(rows):
    for c in range(cols):
        cells.append(f'''(table_cell "r{r+1}c{c+1}" (exclude_from_sim no) (at {round(x0 + c*w, 4)} {round(y0 + r*h, 4)} 0) (size {w} {h}) (margins 0.9525 0.9525 0.9525 0.9525) (span 1 1) (fill (type none)) (effects (font (size 1.27 1.27)) (justify left top)) (uuid "{uuid.uuid4()}"))''')
print(f'''(table (column_count {cols}) (border (external yes) (header yes) (stroke (width 0) (type solid))) (separators (rows yes) (cols yes) (stroke (width 0) (type solid))) (column_widths {" ".join([str(w)]*cols)}) (row_heights {" ".join([str(h)]*rows)}) (uuid "{uuid.uuid4()}") (cells {" ".join(cells)}))''')
