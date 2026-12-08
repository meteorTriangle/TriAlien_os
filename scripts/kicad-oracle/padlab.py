#!/usr/bin/env python3
# 15-C 編輯運算對照用的第二塊測試板（padlab.kicad_pcb）：補 editlab 沒有的東西——
# 各種焊盤（倒角圓角矩形、梯形、橢圓鑽孔偏移、各種自訂形狀圖元、padstack 正內背三組形狀）、
# 起終點顛倒的矩形、半圓與大於 180° 的弧、封裝與板面的文字框，以及起終點顛倒的板面矩形。
# 和 editlab 一樣：先用 pcb_edit.py 的 save 讓 KiCad 10.0.8 存一次，存出的檔才是 fixture。
# 用法：padlab.py <輸出.kicad_pcb>
import sys

import editlab
from editlab import LAYERS, font, uid


def fp(ref: str, back: bool, x: float, y: float, a: float) -> str:
    s = 'B' if back else 'F'
    mir = ' (justify mirror)' if back else ''
    ang = lambda off: f'{(a + off) % 360:g}'  # noqa: E731
    return f'''(footprint "LAB:P{ref}" (layer "{s}.Cu") {uid()} (at {x} {y}{'' if a == 0 else f' {a:g}'})
		(property "Reference" "{ref}" (at 0 -3.5 {ang(0)}) (layer "{s}.SilkS") {uid()} {font(mir)})
		(property "Value" "P{ref}" (at 0 3.5 {ang(0)}) (layer "{s}.Fab") {uid()} {font(mir)})
		(attr smd)
		(fp_rect (start 0.4 0.6) (end -0.4 -0.6) (stroke (width 0.05) (type solid)) (fill no) (layer "{s}.Fab") {uid()})
		(fp_rect (start -2.9 2.9) (end 2.9 -2.9) (stroke (width 0.05) (type solid)) (fill no) (layer "{s}.CrtYd") {uid()})
		(fp_arc (start -2.6 -1.3) (mid -2.2 -0.9) (end -1.8 -1.3) (stroke (width 0.1) (type solid)) (layer "{s}.Fab") {uid()})
		(fp_arc (start 2.4 -2.4) (mid 2.117 -1.717) (end 2.8 -2) (stroke (width 0.1) (type solid)) (layer "{s}.SilkS") {uid()})
		(fp_arc (start 1.3 2.6) (mid 0.9 2.217) (end 0.5 2.6) (stroke (width 0.12) (type solid)) (layer "{s}.SilkS") {uid()})
		(fp_text_box "BOX" (start -2.6 1.6) (end -1 2.6) (margins 0.1 0.1 0.1 0.1) (layer "{s}.Fab") {uid()}
			{font(' (justify left top mirror)' if back else ' (justify left top)', 0.5)}
			(border yes) (stroke (width 0.05) (type solid)))
		(pad "1" smd roundrect (at -2 -1.6 {ang(30)}) (size 0.8 0.6) (layers "{s}.Cu" "{s}.Mask" "{s}.Paste") (roundrect_rratio 0.1) (chamfer_ratio 0.25) (chamfer top_left bottom_right) {uid()})
		(pad "2" smd trapezoid (at -0.8 -1.6 {ang(0)}) (size 0.8 0.6) (rect_delta 0.2 0) (layers "{s}.Cu" "{s}.Mask" "{s}.Paste") {uid()})
		(pad "3" smd trapezoid (at 0.4 -1.6 {ang(90)}) (size 0.8 0.6) (rect_delta 0 0.15) (layers "{s}.Cu" "{s}.Mask" "{s}.Paste") {uid()})
		(pad "4" thru_hole oval (at 0.6 0 {ang(0)}) (size 1.2 0.8) (drill oval 0.8 0.4 (offset 0.1 -0.05)) (layers "*.Cu" "*.Mask") {uid()})
		(pad "5" thru_hole rect (at 2 0 {ang(60)}) (size 1 1) (drill 0.5 (offset -0.1 0.2)) (layers "*.Cu" "*.Mask") {uid()})
		(pad "6" smd custom (at -1.5 0.4 {ang(20)}) (size 0.3 0.3) (layers "{s}.Cu" "{s}.Mask")
			(options (clearance outline) (anchor rect))
			(primitives
				(gr_line (start -0.3 -0.2) (end 0.3 0.2) (width 0.1))
				(gr_arc (start 0.4 0) (mid 0.6 0.2) (end 0.8 0) (width 0.1))
				(gr_rect (start -0.2 0.3) (end -0.5 -0.3) (width 0.05) (fill yes))
				(gr_curve (pts (xy 0 0) (xy 0.1 0.3) (xy 0.3 -0.3) (xy 0.4 0)) (width 0.05))
				(gr_circle (center 0 -0.5) (end 0.15 -0.5) (width 0.05) (fill no))
				(gr_poly (pts (xy 0.2 0.4) (xy 0.5 0.4) (xy 0.35 0.7)) (width 0) (fill yes)))
			{uid()})
		(pad "7" smd circle (at 1 1.5 {ang(0)}) (size 0.6 0.6) (layers "{s}.Cu" "{s}.Mask") (pinfunction "A") (pintype "input") (thermal_bridge_angle 30) {uid()})
		(pad "8" thru_hole rect (at 2.2 1.6 {ang(15)}) (size 1.2 1) (drill 0.6) (layers "*.Cu" "*.Mask")
			(padstack (mode front_inner_back) (layer "Inner" (shape circle) (size 0.9 0.9)) (layer "B.Cu" (shape roundrect) (size 1.4 0.8) (roundrect_rratio 0.2)))
			{uid()})
	)'''


def fp_user(ref: str, x: float, y: float, a: float) -> str:
    """正面封裝，文字放在正反面以外的層（Cmts.User、Dwgs.User、Eco1.User），有的帶鏡像。"""
    return f'''(footprint "LAB:U{ref}" (layer "F.Cu") {uid()} (at {x} {y} {a:g})
		(property "Reference" "{ref}" (at 0 -3 {a:g}) (layer "Cmts.User") {uid()} {font()})
		(property "Value" "U{ref}" (at 0 3 {a:g}) (layer "Dwgs.User") {uid()} {font(' (justify mirror)')})
		(attr smd)
		(fp_text user "E1" (at 1 0 {a + 90:g}) (layer "Eco1.User") {uid()} {font()})
		(fp_text user "E1M" (at -1 0 {a:g}) (unlocked yes) (layer "Eco1.User") {uid()} {font(' (justify left mirror)')})
		(fp_text_box "UB" (start -1 1) (end 1 2) (angle 45) (margins 0.1 0.1 0.1 0.1) (layer "Cmts.User") {uid()}
			{font(' (justify left top)', 0.5)} (border yes) (stroke (width 0.05) (type solid)))
		(fp_line (start -1 -1) (end 1 -1) (stroke (width 0.1) (type solid)) (layer "Dwgs.User") {uid()})
		(pad "1" smd rect (at 0 0 {a:g}) (size 0.5 0.5) (layers "F.Cu" "F.Mask") {uid()})
	)'''


def board() -> str:
    items = [
        f'(gr_rect (start 200 200) (end 85 85) (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts") {uid()})',
        fp('P1', False, 100, 95, 0),
        fp('P2', False, 115, 95, 30),
        fp('P3', False, 130, 95, 90),
        fp('P4', True, 100, 115, 180),
        fp('P5', True, 115, 115, -135),
        fp('P6', False, 130, 115, 12.5),
        f'(gr_rect (start 182 134) (end 175 128) (stroke (width 0.1) (type solid)) (fill yes) (layer "Eco1.User") {uid()})',
        f'(gr_arc (start 166 170) (mid 163 167) (end 160 170) (stroke (width 0.1) (type solid)) (layer "F.SilkS") {uid()})',
        f'(gr_arc (start 170 175) (mid 167.879 177.121) (end 172 172) (stroke (width 0.1) (type solid)) (layer "Dwgs.User") {uid()})',
        f'''(gr_text_box "BOARD BOX" (start 165 140) (end 180 146) (margins 0.5 0.5 0.5 0.5) (layer "F.SilkS") {uid()}
		{font(' (justify left top)')} (border yes) (stroke (width 0.1) (type solid)))''',
        f'''(gr_text_box "ANGLED" (start 185 140) (end 195 146) (margins 0.3 0.3 0.3 0.3) (layer "Cmts.User") {uid()}
		{font(' (justify left top)')} (border no) (stroke (width 0.1) (type solid)))''',
        # 以下加在後面（前面的 uuid 不變）：正反面以外的層上的文字翻面時鏡像怎麼變、讀檔時就有角度的文字框
        fp_user('P7', 100, 135, 60),
        f'(gr_text "DW" (at 165 120 0) (layer "Dwgs.User") {uid()} {font()})',
        f'(gr_text "DWM" (at 175 120 30) (layer "Dwgs.User") {uid()} {font(" (justify mirror)")})',
        f'(gr_text "FM" (at 185 120 0) (layer "F.SilkS") {uid()} {font(" (justify mirror)")})',
        f'(gr_text "BN" (at 195 120 0) (layer "B.SilkS") {uid()} {font()})',
        f'''(gr_text_box "ROT30" (start 165 150) (end 175 154) (angle 30) (margins 0.3 0.3 0.3 0.3) (layer "F.SilkS") {uid()}
		{font(' (justify left top)')} (border yes) (stroke (width 0.1) (type solid)))''',
        f'''(gr_text_box "ROT90" (start 180 150) (end 186 160) (angle 90) (margins 0.3 0.3 0.3 0.3) (layer "B.SilkS") {uid()}
		{font(' (justify left top mirror)')} (border yes) (stroke (width 0.1) (type solid)))''',
    ]
    body = '\n\t'.join(items)
    return f'''(kicad_pcb
	(version 20260206)
	(generator "pcbnew")
	(generator_version "10.0")
	(general (thickness 1.6) (legacy_teardrops no))
	(paper "A4")
{LAYERS}
	(setup (pad_to_mask_clearance 0))
	{body}
)
'''


if __name__ == '__main__':
    editlab.n = 0x500
    open(sys.argv[1], 'w').write(board())
