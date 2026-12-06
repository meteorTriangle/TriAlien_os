#!/usr/bin/env python3
"""DNP 標記錄製用的原理圖：每種符號一個檔，各有「DNP」（dnp_<名稱>）與「一般」（nor_<名稱>）。用法：dnpgen.py <輸出目錄>。"""
import sys
_d = sys.argv[1]
_src = open('/rec/ctxdemo.py', encoding='utf-8').read().split("write('symbol'")[0]
exec(_src)

# （名稱、庫、符號、角度）
SPECS = [
    ('r', 'Device', 'R', 0),
    ('r90', 'Device', 'R', 90),
    ('gate', '74xx', '74LS00', 0),
    ('led', 'Device', 'LED', 0),
    ('npn', 'Device', 'Q_NPN_BCE', 0),
    ('conn', 'Connector_Generic', 'Conn_01x04', 0),
    ('rmir', 'Device', 'R', 270),
]
for key, lib, name, ang in SPECS:
    for pre, dnp in (('dnp_', True), ('nor_', False)):
        s = symbol(f'{lib}:{name}', 'X1', name, 100.33, 100.33)
        if ang:
            s = s.replace('(at 100.33 100.33 0)', f'(at 100.33 100.33 {ang})', 1)
        if dnp:
            s = s.replace('(dnp no)', '(dnp yes)', 1)
        write(pre + key, s, libsym(lib, name))
