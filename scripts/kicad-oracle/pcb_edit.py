#!/usr/bin/env python3
# 15-C 編輯運算的對照答案：用 KiCad 10.0.8 的 pcbnew 模組（kicad/kicad:10.0.8 映像）對電路板做一種編輯後存檔，
# web/packages/pcb-core/board-edit.oracle.test.ts 拿同一塊板用我們的編輯運算做同樣的事，存檔逐位元組比對。
# 只把 KiCad 當黑箱（輸入檔 → 輸出檔），不讀它的原始碼。
# 用法：python3 pcb_edit.py <輸入.kicad_pcb> <輸出目錄> <運算> [<運算> ...]
# 運算（每個都從原檔重新載入，輸出 <輸出目錄>/<運算>.kicad_pcb）：
#   save            不改，直接存
#   fp-rot90        每個封裝以自己的位置為中心逆時針轉 90°
#   fp-rot45        同上，45°
#   fp-rot-30       同上，-30°
#   fp-flip-tb      每個封裝以自己的位置為中心翻面（上下）
#   fp-flip-lr      每個封裝以自己的位置為中心翻面（左右）
#   fp-pivot90      每個封裝以 (100, 100) mm 為中心轉 90°
#   move            所有物件平移 (1.27, -2.54) mm
#   fp-rot30x3      每個封裝以自己的位置為中心轉 30°，連續三次（同一次載入，看累積的捨入）
#   fp-flip-rot30   每個封裝先翻面（上下）再轉 30°（同一次載入）
#   items-rot90     封裝以外的物件（走線、過孔、圖形、文字、覆銅、標註）以 (150, 150) mm 為中心轉 90°
#   items-rot30     同上，30°
#   items-flip-tb   封裝以外的物件以 (150, 150) mm 為中心翻面（上下）
#   items-flip-lr   同上，左右
#   delete-tracks   刪除所有走線與過孔
#   pad-rot90       每個焊盤單獨以自己的位置為中心轉 90°（GUI 只選焊盤按 R）；pad-rot30 同上 30°
#   pad-move        每個焊盤單獨平移 (0.5, -0.25) mm
#   text-rot90      每個封裝的 Reference、Value 欄位與 fp_text 以自己的位置為中心轉 90°；text-rot30 同上 30°
#   text-move       同上的文字平移 (0.5, -0.25) mm
#   a+b             同一次載入依序做運算 a 與 b（例如 items-rot90+items-rot45）
import sys

import pcbnew

MM = pcbnew.FromMM


def vec(x, y):
    return pcbnew.VECTOR2I(MM(x), MM(y))


def deg(a):
    return pcbnew.EDA_ANGLE(a, pcbnew.DEGREES_T)


def others(b):
    return list(b.GetTracks()) + list(b.GetDrawings()) + list(b.Zones())


def everything(b):
    return list(b.GetFootprints()) + others(b)


def pads(b):
    return [p for f in b.GetFootprints() for p in f.Pads()]


def texts(b):
    out = []
    for f in b.GetFootprints():
        out += [f.Reference(), f.Value()]
        out += [g.Cast() for g in f.GraphicalItems() if g.GetClass() == 'PCB_TEXT']
    return out


def run(b, op):
    if '+' in op:
        for o in op.split('+'):
            run(b, o)
        return
    TB = pcbnew.FLIP_DIRECTION_TOP_BOTTOM
    LR = pcbnew.FLIP_DIRECTION_LEFT_RIGHT
    if op == 'save':
        return
    if op == 'fp-rot30x3':
        for _ in range(3):
            for f in b.GetFootprints():
                f.Rotate(f.GetPosition(), deg(30))
    elif op == 'fp-flip-rot30':
        for f in b.GetFootprints():
            f.Flip(f.GetPosition(), TB)
            f.Rotate(f.GetPosition(), deg(30))
    elif op.startswith('fp-rot'):
        a = float(op[len('fp-rot'):])
        for f in b.GetFootprints():
            f.Rotate(f.GetPosition(), deg(a))
    elif op == 'fp-flip-tb':
        for f in b.GetFootprints():
            f.Flip(f.GetPosition(), TB)
    elif op == 'fp-flip-lr':
        for f in b.GetFootprints():
            f.Flip(f.GetPosition(), LR)
    elif op == 'fp-pivot90':
        for f in b.GetFootprints():
            f.Rotate(vec(100, 100), deg(90))
    elif op == 'move':
        for i in everything(b):
            i.Move(vec(1.27, -2.54))
    elif op.startswith('items-rot'):
        a = float(op[len('items-rot'):])
        for i in others(b):
            i.Rotate(vec(150, 150), deg(a))
    elif op == 'items-flip-tb':
        for i in others(b):
            i.Flip(vec(150, 150), TB)
    elif op == 'items-flip-lr':
        for i in others(b):
            i.Flip(vec(150, 150), LR)
    elif op == 'delete-tracks':
        for t in list(b.GetTracks()):
            b.Remove(t)
    elif op.startswith('pad-rot'):
        a = float(op[len('pad-rot'):])
        for p in pads(b):
            p.Rotate(p.GetPosition(), deg(a))
    elif op == 'pad-move':
        for p in pads(b):
            p.Move(vec(0.5, -0.25))
    elif op.startswith('text-rot'):
        a = float(op[len('text-rot'):])
        for t in texts(b):
            t.Rotate(t.GetPosition(), deg(a))
    elif op == 'text-move':
        for t in texts(b):
            t.Move(vec(0.5, -0.25))
    else:
        raise SystemExit('unknown op ' + op)


def main():
    src, out, ops = sys.argv[1], sys.argv[2], sys.argv[3:]
    for op in ops:
        b = pcbnew.LoadBoard(src)
        run(b, op)
        pcbnew.SaveBoard('%s/%s.kicad_pcb' % (out, op), b)
        print('ok', op, flush=True)


main()
