#!/usr/bin/env python3
"""產生只含一個物件的小原理圖，用來在 KiCad 中按右鍵記錄情境選單（由 inside.sh 呼叫）。

每個物件的外框中心都落在物件上：記錄時先「Zoom to Objects」再對畫布中心按右鍵。
用法：ctxdemo.py <輸出目錄>
"""
import os
import sys
import uuid

SYMDIR = '/usr/share/kicad/symbols'


def block(text, start):
    depth = 0
    for i in range(start, len(text)):
        c = text[i]
        if c == '"':
            # 跳過字串
            j = i + 1
            while text[j] != '"':
                j += 2 if text[j] == '\\' else 1
            continue
        if c == '(':
            depth += 1
        elif c == ')':
            depth -= 1
            if depth == 0:
                return text[start:i + 1]
    raise ValueError('unbalanced')


def libsym(lib, name):
    text = open(f'{SYMDIR}/{lib}.kicad_sym', encoding='utf-8').read()
    i = text.index(f'(symbol "{name}"')
    b = block(text, i)
    return b.replace(f'(symbol "{name}"', f'(symbol "{lib}:{name}"', 1)


def U():
    return str(uuid.uuid4())


ROOT = U()


def sch(body, libs=''):
    return f'''(kicad_sch
\t(version 20260306)
\t(generator "eeschema")
\t(generator_version "10.0")
\t(uuid "{ROOT}")
\t(paper "A4")
\t(lib_symbols
{libs}
\t)
{body}
\t(sheet_instances
\t\t(path "/"
\t\t\t(page "1")
\t\t)
\t)
\t(embedded_fonts no)
)
'''


def symbol(lib_id, ref, value, x, y, unit=1, fp='', hide=False):
    h = ' (hide yes)' if hide else ''
    return f'''\t(symbol
\t\t(lib_id "{lib_id}")
\t\t(at {x} {y} 0)
\t\t(unit {unit})
\t\t(exclude_from_sim no)
\t\t(in_bom yes)
\t\t(on_board yes)
\t\t(dnp no)
\t\t(uuid "{U()}")
\t\t(property "Reference" "{ref}"
\t\t\t(at {x} {y - 7.62} 0)
\t\t\t(effects (font (size 1.27 1.27)){h})
\t\t)
\t\t(property "Value" "{value}"
\t\t\t(at {x} {y + 7.62} 0)
\t\t\t(effects (font (size 1.27 1.27)){h})
\t\t)
\t\t(property "Footprint" "{fp}"
\t\t\t(at {x} {y} 0)
\t\t\t(effects (font (size 1.27 1.27)) (hide yes))
\t\t)
\t\t(property "Datasheet" "~"
\t\t\t(at {x} {y} 0)
\t\t\t(effects (font (size 1.27 1.27)) (hide yes))
\t\t)
\t\t(instances
\t\t\t(project "ctx"
\t\t\t\t(path "/{ROOT}"
\t\t\t\t\t(reference "{ref}")
\t\t\t\t\t(unit {unit})
\t\t\t\t)
\t\t\t)
\t\t)
\t)
'''


def write(name, body, libs=''):
    d = os.path.join(sys.argv[1], name)
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, f'{name}.kicad_sch'), 'w', encoding='utf-8') as f:
        f.write(sch(body, libs))
    with open(os.path.join(d, f'{name}.kicad_pro'), 'w', encoding='utf-8') as f:
        f.write('{}\n')


write('symbol', symbol('Device:R', 'R1', '10k', 100.33, 100.33), libsym('Device', 'R'))
write('unit', symbol('74xx:74LS00', 'U1', '74LS00', 100.33, 100.33), libsym('74xx', '74LS00'))
# 電源符號的欄位隱藏：外框只剩符號本體，中心才會落在符號上
write('power', symbol('power:GND', '#PWR01', 'GND', 100.33, 100.33, hide=True), libsym('power', 'GND'))
write('wire', f'\t(wire (pts (xy 80.01 100.33) (xy 120.65 100.33)) (stroke (width 0) (type default)) (uuid "{U()}"))\n')
# 空白處（沒有選取時）：同樣一條導線，對畫布角落按右鍵（另開一個檔，避免重開同一檔時 KiCad 的鎖定檔對話框）
write('empty', f'\t(wire (pts (xy 80.01 100.33) (xy 120.65 100.33)) (stroke (width 0) (type default)) (uuid "{U()}"))\n')
write('bus', f'\t(bus (pts (xy 80.01 100.33) (xy 120.65 100.33)) (stroke (width 0) (type default)) (uuid "{U()}"))\n')
write('noconnect', f'\t(no_connect (at 100.33 100.33) (uuid "{U()}"))\n')
write('label', f'\t(label "NET_A" (at 95.25 101.6 0) (effects (font (size 2.54 2.54)) (justify left bottom)) (uuid "{U()}"))\n')
write('glabel', f'\t(global_label "GNET" (shape input) (at 100.33 100.33 0) (effects (font (size 1.27 1.27)) (justify left)) (uuid "{U()}"))\n')
write('hlabel', f'\t(hierarchical_label "HNET" (shape input) (at 100.33 100.33 0) (effects (font (size 1.27 1.27)) (justify left)) (uuid "{U()}"))\n')
# 方向標籤（netclass 旗標）：Netclass 欄位隱藏，外框只剩旗標本身
write('directive', f'''\t(netclass_flag "" (length 2.54) (shape round) (at 100.33 100.33 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "{U()}")
\t\t(property "Netclass" "Default" (at 101.6 97.79 0) (effects (font (size 1.27 1.27) italic) (justify left) (hide yes)))
\t)
''')
write('text', f'\t(text "Some text" (exclude_from_sim no) (at 90.17 101.6 0) (effects (font (size 2.54 2.54)) (justify left bottom)) (uuid "{U()}"))\n')
write('junction', f'''\t(wire (pts (xy 80.01 100.33) (xy 120.65 100.33)) (stroke (width 0) (type default)) (uuid "{U()}"))
\t(wire (pts (xy 100.33 80.01) (xy 100.33 120.65)) (stroke (width 0) (type default)) (uuid "{U()}"))
\t(junction (at 100.33 100.33) (diameter 0) (color 0 0 0 0) (uuid "{U()}"))
''')
write('sheet', f'''\t(sheet
\t\t(at 80.01 80.01)
\t\t(size 40.64 30.48)
\t\t(exclude_from_sim no)
\t\t(in_bom yes)
\t\t(on_board yes)
\t\t(dnp no)
\t\t(stroke (width 0.1524) (type solid))
\t\t(fill (color 0 0 0 0.0000))
\t\t(uuid "{U()}")
\t\t(property "Sheetname" "child" (at 80.01 79.3 0) (effects (font (size 1.27 1.27)) (justify left bottom)))
\t\t(property "Sheetfile" "child.kicad_sch" (at 80.01 111.07 0) (effects (font (size 1.27 1.27)) (justify left top)))
\t\t(instances (project "ctx" (path "/{ROOT}" (page "2"))))
\t)
''')
