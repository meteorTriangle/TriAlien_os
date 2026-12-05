#!/usr/bin/env python3
"""讀出 KiCad 偏好設定「Hotkeys」頁的整份清單（由 actions-inside.sh 呼叫）。

用法：actions-dump.py <輸出檔>
每列輸出「指令 TAB 快捷鍵 TAB 替代鍵 TAB 說明」，區段標題列輸出「# 區段名稱」。
"""
import sys

import pyatspi


def frames():
    desk = pyatspi.Registry.getDesktop(0)
    for i in range(desk.childCount):
        app = desk.getChildAtIndex(i)
        if app is None:
            continue
        for j in range(app.childCount):
            f = app.getChildAtIndex(j)
            if f is not None:
                yield f


def find_table(n, d=0):
    if n is None or d > 40:
        return None
    if n.getRoleName() == 'tree table':
        return n
    for i in range(n.childCount):
        t = find_table(n.getChildAtIndex(i), d + 1)
        if t is not None:
            return t
    return None


def text_of(n):
    if n.name:
        return n.name
    try:
        return n.queryText().getText(0, -1)
    except Exception:
        return ''


def cell_text(cell):
    # 樹狀欄（第一欄）的文字在子節點（展開鈕＋文字）
    s = text_of(cell)
    if s:
        return s
    return ' '.join(x for x in (text_of(cell.getChildAtIndex(i)) for i in range(cell.childCount)) if x)


def main():
    dlg = next(f for f in frames() if (f.name or '') == 'Preferences')
    table = find_table(dlg)
    t = table.queryTable()
    out = []
    for r in range(t.nRows):
        cells = [cell_text(t.getAccessibleAt(r, c)) for c in range(t.nColumns)]
        cmd, key, alt, desc = (cells + ['', '', '', ''])[:4]
        if not key and not alt and not desc and r + 1 < t.nRows:
            # 區段標題（沒有其他欄位）；一般指令至少有替代鍵（actions-inside.sh 放入的獨特按鍵）
            out.append(f'# {cmd}')
        else:
            out.append('\t'.join(x.replace('\t', ' ').replace('\n', ' ') for x in (cmd, key, alt, desc)))
    with open(sys.argv[1], 'w', encoding='utf-8') as f:
        f.write('\n'.join(out) + '\n')


main()
