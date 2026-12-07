#!/usr/bin/env python3
"""把封裝編輯器編輯行為的錄製結果（/tmp/kdlg/fpedit-*.txt，由 rec-fpedit*.sh 產生）整理成測試用的固定檔（D14-3）。
用法：python3 scripts/kicad10-ui/export-fpedit.py [錄製目錄=/tmp/kdlg]
每個結果只留 `(footprint …)` 區塊（括號配對截斷，去掉電路板檔尾端），寫到 web/packages/fp-editor/fixtures/kicad-edit/<實驗名>.txt。"""
import glob
import os
import sys

src = sys.argv[1] if len(sys.argv) > 1 else '/tmp/kdlg'
dst = os.path.join(os.path.dirname(__file__), '..', '..', 'web', 'packages', 'fp-editor', 'fixtures', 'kicad-edit')
os.makedirs(dst, exist_ok=True)


def block(txt):
    i = txt.index('(footprint')
    depth = 0
    in_str = False
    esc = False
    for j in range(i, len(txt)):
        c = txt[j]
        if in_str:
            if esc:
                esc = False
            elif c == '\\':
                esc = True
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
        elif c == '(':
            depth += 1
        elif c == ')':
            depth -= 1
            if depth == 0:
                return txt[i:j + 1] + '\n'
    raise SystemExit('unbalanced')


n = 0
for f in sorted(glob.glob(os.path.join(src, 'fpedit-*.txt'))):
    name = os.path.basename(f)[len('fpedit-'):-len('.txt')]
    with open(f) as fh:
        out = block(fh.read())
    with open(os.path.join(dst, name + '.txt'), 'w') as fh:
        fh.write(out)
    n += 1
print(f'exported {n} recordings to {os.path.normpath(dst)}')
