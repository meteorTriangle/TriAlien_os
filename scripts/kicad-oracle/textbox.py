#!/usr/bin/env python3
# 15-E 文字外框的對照答案：用 KiCad 10.0.8 的 pcbnew 模組量 PCB 文字的外框（只量尺寸，不取字形資料）。
# 只把 KiCad 當黑箱（輸入規格 → 外框數字），不讀它的原始碼。
# 用法：scripts/kicad-py-docker.sh textbox.py <規格.json> <輸出.json>
# 規格：[{"text", "size": [w, h], "thickness", "h": "left"|"center"|"right", "v": "top"|"center"|"bottom",
#         "mirror": bool, "angle": 度, "italic": bool, "bold": bool, "layer": "F.Cu"}, …]
# 輸出：每筆 {"bbox": [x0, y0, x1, y1]（GetBoundingBox）, "shape": [x0, y0, x1, y1]（GetEffectiveTextShape 的外框）}，
#       mm，文字錨點在 (0, 0)。
import json
import sys

import pcbnew


def box(b):
    return [b.GetX() / 1e6, b.GetY() / 1e6, b.GetRight() / 1e6, b.GetBottom() / 1e6]


def main():
    spec = json.load(open(sys.argv[1]))
    board = pcbnew.BOARD()
    H = {'left': pcbnew.GR_TEXT_H_ALIGN_LEFT, 'center': pcbnew.GR_TEXT_H_ALIGN_CENTER, 'right': pcbnew.GR_TEXT_H_ALIGN_RIGHT}
    V = {'top': pcbnew.GR_TEXT_V_ALIGN_TOP, 'center': pcbnew.GR_TEXT_V_ALIGN_CENTER, 'bottom': pcbnew.GR_TEXT_V_ALIGN_BOTTOM}
    out = []
    for s in spec:
        t = pcbnew.PCB_TEXT(board)
        board.Add(t)
        t.SetLayer(board.GetLayerID(s.get('layer', 'F.Cu')))
        t.SetText(s['text'])
        w, h = s.get('size', [1.5, 1.5])
        t.SetTextSize(pcbnew.VECTOR2I(pcbnew.FromMM(w), pcbnew.FromMM(h)))
        t.SetTextThickness(pcbnew.FromMM(s.get('thickness', 0.3)))
        t.SetHorizJustify(H[s.get('h', 'center')])
        t.SetVertJustify(V[s.get('v', 'center')])
        t.SetMirrored(bool(s.get('mirror', False)))
        t.SetItalic(bool(s.get('italic', False)))
        t.SetBold(bool(s.get('bold', False)))
        t.SetTextAngleDegrees(float(s.get('angle', 0)))
        t.SetPosition(pcbnew.VECTOR2I(0, 0))
        r = {'bbox': box(t.GetBoundingBox())}
        try:
            r['shape'] = box(t.GetEffectiveTextShape().BBox())
        except Exception as e:  # noqa: BLE001
            r['shape_err'] = str(e)
        out.append(r)
    json.dump(out, open(sys.argv[2], 'w'))


main()
