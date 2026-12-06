#!/usr/bin/env python3
"""DNP 標記的幾何（受控實驗）：自訂的長方形符號（沒有欄位、有無腳位），各一個檔 dnpbox_<名稱>。用法：dnpgen2.py <輸出目錄>。"""
import sys
_d = sys.argv[1]
_src = open('/rec/ctxdemo.py', encoding='utf-8').read().split("write('symbol'")[0]
exec(_src)

# 長方形（mm，以原點為中心）、腳位列表 [(x, y, 角度, 長度)]
def vp(ln):
    t = 2.54 + ln
    return [(0, t, 270, ln), (0, -t, 90, ln)]


BOXES = {
    'b1': (2.54, 2.54, []),
    'b2': (5.08, 12.7, []),
    'b3': (12.7, 5.08, []),
    'b4': (25.4, 12.7, []),
    'p1': (5.08, 5.08, [(-5.08, 0, 0, 2.54), (5.08, 0, 180, 2.54)]),
    'p2': (5.08, 5.08, [(0, 7.62, 270, 5.08), (0, -7.62, 90, 5.08)]),
    'p3': (10.16, 7.62, [(-10.16, 2.54, 0, 5.08), (-10.16, -2.54, 0, 5.08), (10.16, 0, 180, 5.08)]),
    # 腳位文字隱藏（q 系列，在 libbox 以名稱開頭 q 判斷）：垂直腳位長度 50／100／200／400 mil、水平腳位、單腳、四腳
    'q1': (5.08, 5.08, vp(1.27)),
    'q2': (5.08, 5.08, vp(2.54)),
    'q3': (5.08, 5.08, vp(5.08)),
    'q4': (5.08, 5.08, vp(10.16)),
    'q5': (5.08, 5.08, [(-5.08, 0, 0, 2.54), (5.08, 0, 180, 2.54)]),
    'q6': (5.08, 5.08, [(0, 7.62, 270, 5.08)]),
    'q7': (5.08, 5.08, [(0, 5.08, 270, 2.54), (0, -5.08, 90, 2.54), (-5.08, 0, 0, 2.54), (5.08, 0, 180, 2.54)]),
}


def libbox(name, w, h, pins):
    p = ''.join(f'''
\t\t\t(pin passive line (at {x} {y} {a}) (length {ln}) (name "~" (effects (font (size 1.27 1.27)))) (number "{i + 1}" (effects (font (size 1.27 1.27)))))''' for i, (x, y, a, ln) in enumerate(pins))
    hide = ' (pin_numbers (hide yes)) (pin_names (offset 0) (hide yes))' if name.startswith('q') else ''
    return f'''\t\t(symbol "T:{name}"{hide} (exclude_from_sim no) (in_bom yes) (on_board yes)
\t\t\t(property "Reference" "T" (at 0 0 0) (effects (font (size 1.27 1.27))))
\t\t\t(property "Value" "{name}" (at 0 0 0) (effects (font (size 1.27 1.27))))
\t\t\t(symbol "{name}_0_1"
\t\t\t\t(rectangle (start {-w / 2} {h / 2}) (end {w / 2} {-h / 2}) (stroke (width 0.254) (type default)) (fill (type none)))
\t\t\t){f'''
\t\t\t(symbol "{name}_1_1"{p}
\t\t\t)''' if pins else ''}
\t\t)'''


for name, (w, h, pins) in BOXES.items():
    s = symbol(f'T:{name}', 'T1', name, 100.33, 100.33, hide=True)
    write('dnpbox_' + name, s.replace('(dnp no)', '(dnp yes)', 1), libbox(name, w, h, pins))
