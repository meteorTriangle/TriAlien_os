#!/usr/bin/env python3
# 15-H1 選取外框的對照答案：用 KiCad 10.0.8 的 pcbnew 模組印出板上每個封裝、欄位、走線與過孔的 GetBoundingBox（nm）。
# 只把 KiCad 當黑箱（板子 → 外框數字），不讀它的原始碼。
# 用法：scripts/kicad-py-docker.sh bbox.py <板.kicad_pcb>（在板子所在的目錄執行）
import sys

import pcbnew


def bx(r):
    return (r.GetX(), r.GetY(), r.GetRight(), r.GetBottom())


def main():
    b = pcbnew.LoadBoard(sys.argv[1])
    for f in b.GetFootprints():
        print('footprint', f.GetReference(), 'with text', bx(f.GetBoundingBox()), 'without text', bx(f.GetBoundingBox(False, False)))
        for fl in f.GetFields():
            print('  field', fl.GetName(), repr(fl.GetText()), 'visible' if fl.IsVisible() else 'hidden', bx(fl.GetBoundingBox()))
    for t in b.GetTracks():
        print(t.GetClass(), bx(t.GetBoundingBox()))


main()
