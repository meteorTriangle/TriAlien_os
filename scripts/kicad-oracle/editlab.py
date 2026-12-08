#!/usr/bin/env python3
# 15-C 編輯運算對照用的測試板（editlab.kicad_pcb）：六層銅，各種角度與兩面的封裝（每種子物件、每種焊盤），
# 各種角度與對齊的板面文字、每種板面圖形、每種過孔、走線與弧、覆銅與禁止區、五種標註、對位標記。
# 物件的位置安排成：封裝在左上（x 95..150、y 90..140），走線在右下（x 160..210、y 160..195），
# 以 (150, 150) 為中心旋轉或翻面後也不會互相接觸（避免 KiCad 存檔時依連通性改網路）。
# 這個檔不是最終的測試輸入：先用 pcb_edit.py 的 save 讓 KiCad 10.0.8 讀進來再存一次，存出的檔才是 fixture。
# 用法：editlab.py <輸出.kicad_pcb>
import sys

COPPER = ['F.Cu', 'In1.Cu', 'In2.Cu', 'In3.Cu', 'In4.Cu', 'B.Cu']
LAYERS = '''	(layers
		(0 "F.Cu" signal)
		(4 "In1.Cu" signal)
		(6 "In2.Cu" signal)
		(8 "In3.Cu" signal)
		(10 "In4.Cu" signal)
		(2 "B.Cu" signal)
		(9 "F.Adhes" user "F.Adhesive")
		(11 "B.Adhes" user "B.Adhesive")
		(13 "F.Paste" user)
		(15 "B.Paste" user)
		(5 "F.SilkS" user "F.Silkscreen")
		(7 "B.SilkS" user "B.Silkscreen")
		(1 "F.Mask" user)
		(3 "B.Mask" user)
		(17 "Dwgs.User" user "User.Drawings")
		(19 "Cmts.User" user "User.Comments")
		(21 "Eco1.User" user "User.Eco1")
		(23 "Eco2.User" user "User.Eco2")
		(25 "Edge.Cuts" user)
		(27 "Margin" user)
		(31 "F.CrtYd" user "F.Courtyard")
		(29 "B.CrtYd" user "B.Courtyard")
		(35 "F.Fab" user)
		(33 "B.Fab" user)
	)'''

n = 0


def uid() -> str:
    global n
    n += 1
    return f'(uuid "e1000000-0000-0000-0000-{n:012d}")'


def font(extra: str = '', size: float = 1) -> str:
    return f'(effects (font (size {size} {size}) (thickness 0.15)){extra})'


def fp(name: str, ref: str, back: bool, x: float, y: float, a: float, locked: bool = False) -> str:
    """一個封裝：每種圖形、文字、焊盤各一個以上。文字與焊盤的角度是絕對角度（封裝角度＋本身的偏移）。"""
    s = 'B' if back else 'F'
    mir = ' (justify mirror)' if back else ''
    mirl = ' (justify left mirror)' if back else ' (justify left)'
    ang = lambda off: f'{(a + off) % 360:g}'  # noqa: E731
    lock = ' (locked yes)' if locked else ''
    return f'''(footprint "LAB:{name}"{lock} (layer "{s}.Cu") {uid()} (at {x} {y}{'' if a == 0 else f' {a:g}'})
		(property "Reference" "{ref}" (at 0 -3.5 {ang(0)}) (layer "{s}.SilkS") {uid()} {font(mir)})
		(property "Value" "{name}" (at 0 3.5 {ang(90)}) (layer "{s}.Fab") {uid()} {font(mir)})
		(property "Footprint" "LAB:{name}" (at 1 1 {ang(0)}) (layer "{s}.Fab") (hide yes) {uid()} {font(mir)})
		(property "MPN" "X-{ref}" (at 2.5 -2.5 {ang(200)}) (unlocked yes) (layer "{s}.Fab") {uid()} {font(mirl)})
		(attr smd)
		(fp_line (start -3 -2.5) (end 3 -2.5) (stroke (width 0.12) (type solid)) (layer "{s}.SilkS") {uid()})
		(fp_rect (start -3.2 -3) (end 3.2 3) (stroke (width 0.05) (type solid)) (fill no) (layer "{s}.CrtYd") {uid()})
		(fp_circle (center -2.2 1.8) (end -1.9 1.8) (stroke (width 0.1) (type solid)) (fill yes) (layer "{s}.SilkS") {uid()})
		(fp_arc (start 1.5 2.4) (mid 2.2 1.7) (end 2.9 2.4) (stroke (width 0.1) (type solid)) (layer "{s}.Fab") {uid()})
		(fp_poly (pts (xy -1 -2.2) (xy 0 -1.7) (xy 1 -2.2)) (stroke (width 0.1) (type solid)) (fill yes) (layer "{s}.Fab") {uid()})
		(fp_curve (pts (xy -2.8 0.5) (xy -2.4 1.3) (xy -1.6 -0.3) (xy -1.2 0.5)) (stroke (width 0.1) (type solid)) (layer "{s}.Fab") {uid()})
		(fp_text user "${{REFERENCE}}" (at 0 0 {ang(30)}) (layer "{s}.Fab") {uid()} {font(mir, 0.8)})
		(fp_text user "UL" (at -1.5 -1 {ang(250)}) (unlocked yes) (layer "{s}.SilkS") {uid()} {font(mir, 0.6)})
		(pad "1" smd rect (at -2 0 {ang(0)}) (size 1 1.4) (layers "{s}.Cu" "{s}.Mask" "{s}.Paste") (net "P{ref}") {uid()})
		(pad "2" thru_hole circle (at 2 0 {ang(0)}) (size 1.6 1.6) (drill 0.8 (offset 0.2 0.1)) (layers "*.Cu" "*.Mask") (net "P{ref}") {uid()})
		(pad "3" smd roundrect (at 0 -1 {ang(45)}) (size 0.8 0.5) (layers "{s}.Cu" "{s}.Mask" "{s}.Paste") (roundrect_rratio 0.25) {uid()})
		(pad "4" smd custom (at 0 1.4 {ang(0)}) (size 0.4 0.4) (layers "{s}.Cu" "{s}.Mask")
			(options (clearance outline) (anchor circle))
			(primitives (gr_poly (pts (xy 0.6 0) (xy 0.2 -0.4) (xy -0.4 -0.4) (xy -0.4 0.4) (xy 0.2 0.4)) (width 0) (fill yes)) (gr_circle (center 0.5 0) (end 0.7 0) (width 0.05) (fill no)))
			{uid()})
		(pad "" np_thru_hole oval (at 2.6 1.9 {ang(90)}) (size 0.6 1) (drill oval 0.6 1) (layers "*.Cu" "*.Mask") {uid()})
		(model "${{KICAD10_3DMODEL_DIR}}/Resistor_SMD.3dshapes/R_0603_1608Metric.step" (offset (xyz 0.1 0.2 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 45)))
	)'''


# 板面文字不能寫 `(unlocked yes)`：KiCad 10.0.8 讀到會當掉（實測 exit 139）。
def gr_text(text: str, x: float, y: float, a: float, layer: str = 'F.SilkS', extra: str = '') -> str:
    return f'(gr_text "{text}" (at {x} {y} {a:g}) (layer "{layer}") {uid()} {font(extra)})'


def board() -> str:
    items = [
        f'(gr_rect (start 85 85) (end 220 200) (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts") {uid()})',
        fp('A0', 'U1', False, 100, 95, 0),
        fp('A30', 'U2', False, 115, 95, 30),
        fp('A90', 'U3', True, 130, 95, 90),
        fp('A225', 'U4', True, 145, 95, -135, locked=True),
        fp('A180', 'U5', False, 100, 115, 180),
        fp('A270', 'U6', True, 115, 115, 270),
        fp('A12', 'U7', False, 130, 115, 12.5),
        fp('A315', 'U8', True, 145, 115, 315),
        gr_text('T0', 165, 100, 0),
        gr_text('T30', 175, 100, 30),
        gr_text('T90', 185, 100, 90),
        gr_text('T180', 195, 100, 180),
        gr_text('T270', 205, 100, 270),
        gr_text('T315', 165, 110, 315),
        gr_text('TB45', 175, 110, 45, 'B.SilkS', ' (justify mirror)'),
        gr_text('T200', 185, 110, 200),
        gr_text('TLT', 195, 110, 0, 'F.Fab', ' (justify left top)'),
        gr_text('TRB', 205, 110, 120, 'B.Fab', ' (justify right bottom mirror)'),
        f'(gr_line (start 160 120) (end 170 125) (stroke (width 0.15) (type solid)) (layer "F.SilkS") {uid()})',
        f'(gr_circle (center 180 122) (end 182 123) (stroke (width 0.1) (type dash)) (fill no) (layer "Dwgs.User") {uid()})',
        f'(gr_arc (start 190 120) (mid 193 122) (end 196 120) (stroke (width 0.1) (type solid)) (layer "B.Fab") {uid()})',
        f'(gr_poly (pts (xy 200 120) (xy 205 120) (xy 203 126)) (stroke (width 0.1) (type solid)) (fill yes) (layer "F.Mask") {uid()})',
        f'(gr_curve (pts (xy 160 130) (xy 163 127) (xy 167 133) (xy 170 130)) (stroke (width 0.1) (type solid)) (layer "Cmts.User") {uid()})',
        f'(gr_rect (start 175 128) (end 182 134) (stroke (width 0.1) (type solid)) (fill no) (layer "Eco1.User") {uid()})',
        f'(target plus (at 190 130) (size 3) (width 0.1) (layer "Edge.Cuts") {uid()})',
        f'(target x (at 197 130) (size 2) (width 0.1) (layer "Edge.Cuts") {uid()})',
        f'''(dimension (type aligned) (layer "Dwgs.User") {uid()} (pts (xy 160 140) (xy 175 145)) (height 3)
		(format (prefix "") (suffix "") (units 3) (units_format 1) (precision 4))
		(style (thickness 0.1) (arrow_length 1.27) (text_position_mode 0) (arrow_direction outward) (extension_height 0.58642) (extension_offset 0.5) (keep_text_aligned yes))
		(gr_text "15.8114 mm" (at 0 0 0) (layer "Dwgs.User") {uid()} {font()}))''',
        f'''(dimension (type orthogonal) (layer "Dwgs.User") {uid()} (pts (xy 180 140) (xy 190 146)) (height -4) (orientation 0)
		(format (prefix "") (suffix "") (units 3) (units_format 1) (precision 4))
		(style (thickness 0.1) (arrow_length 1.27) (text_position_mode 0) (arrow_direction outward) (extension_height 0.58642) (extension_offset 0.5) (keep_text_aligned yes))
		(gr_text "10.0000 mm" (at 0 0 0) (layer "Dwgs.User") {uid()} {font()}))''',
        f'''(dimension (type leader) (layer "Dwgs.User") {uid()} (pts (xy 195 140) (xy 200 136))
		(format (prefix "") (suffix "") (units 0) (units_format 0) (precision 4) (override_value "NOTE"))
		(style (thickness 0.1) (arrow_length 1.27) (text_position_mode 0) (arrow_direction outward) (text_frame 1) (extension_offset 0.5))
		(gr_text "NOTE" (at 205 136 0) (layer "Dwgs.User") {uid()} {font()}))''',
        f'''(dimension (type center) (layer "Dwgs.User") {uid()} (pts (xy 165 150) (xy 167 150))
		(style (thickness 0.1) (arrow_length 1.27) (text_position_mode 0) (arrow_direction outward) (extension_offset 0) (keep_text_aligned yes)))''',
        f'''(dimension (type radial) (layer "Dwgs.User") {uid()} (pts (xy 180 150) (xy 183 152)) (leader_length 3)
		(format (prefix "R ") (suffix "") (units 3) (units_format 1) (precision 4))
		(style (thickness 0.1) (arrow_length 1.27) (text_position_mode 0) (arrow_direction outward) (extension_offset 0.5) (keep_text_aligned no))
		(gr_text "R 3.6056 mm" (at 0 0 0) (layer "Dwgs.User") {uid()} {font()}))''',
    ]
    # 走線：每層一條、不同網路，互不接觸
    for i, layer in enumerate(COPPER):
        y = 160 + i * 4
        items.append(f'(segment (start 160 {y}) (end 175 {y + 1.5}) (width {0.2 + i * 0.05:g}) (layer "{layer}") (net "N{i + 1}") {uid()})')
    items += [
        f'(arc (start 180 160) (mid 184 163) (end 188 160) (width 0.3) (layer "F.Cu") (net "N7") {uid()})',
        f'(arc (start 180 168) (mid 182 166) (end 186 167) (width 0.25) (layer "B.Cu") (net "N8") {uid()})',
        f'(arc (start 180 176) (mid 183 179) (end 186 176) (width 0.2) (layer "In2.Cu") (net "N9") {uid()})',
        f'(segment (start 195 160) (end 200 165) (width 0.2) (layer "F.Cu") {uid()})',
        f'(via (at 192 172) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net "N10") {uid()})',
        f'(via blind (at 196 172) (size 0.6) (drill 0.3) (layers "F.Cu" "In2.Cu") (net "N11") {uid()})',
        f'(via blind (at 200 172) (size 0.6) (drill 0.3) (layers "In3.Cu" "B.Cu") (net "N12") {uid()})',
        f'(via blind (at 204 172) (size 0.6) (drill 0.3) (layers "In1.Cu" "In4.Cu") (net "N13") {uid()})',
        f'(via micro (at 192 178) (size 0.3) (drill 0.1) (layers "F.Cu" "In1.Cu") (net "N14") {uid()})',
        f'(via micro (at 196 178) (size 0.3) (drill 0.1) (layers "In4.Cu" "B.Cu") (net "N15") {uid()})',
        f'(via (at 200 178) (size 0.7) (drill 0.35) (layers "F.Cu" "B.Cu") (net "N10") (free yes) {uid()})',
        f'(via (at 204 178) (size 0.9) (drill 0.45) (layers "F.Cu" "B.Cu") (locked yes) (net "N16") {uid()})',
        f'''(zone (net "N17") (layer "In2.Cu") {uid()} (hatch edge 0.5)
		(connect_pads (clearance 0.3))
		(min_thickness 0.25) (filled_areas_thickness no)
		(fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5))
		(polygon (pts (xy 160 185) (xy 175 185) (xy 175 195) (xy 160 195)))
		(filled_polygon (layer "In2.Cu") (pts (xy 160.5 185.5) (xy 174.5 185.5) (xy 174.5 194.5) (xy 160.5 194.5))))''',
        f'''(zone (net "N18") (layers "F.Cu" "B.Cu") {uid()} (name "TWO") (hatch full 0.508)
		(priority 2)
		(connect_pads yes (clearance 0.3))
		(min_thickness 0.25) (filled_areas_thickness no)
		(fill (mode hatch) (thermal_gap 0.5) (thermal_bridge_width 0.5) (hatch_thickness 0.5) (hatch_gap 0.6) (hatch_orientation 15))
		(polygon (pts (xy 180 185) (xy 192 185) (xy 192 195) (xy 180 195))))''',
        f'''(zone (net "") (layers "F.Cu" "In1.Cu" "B.Cu") {uid()} (name "KEEP") (hatch edge 0.5)
		(connect_pads (clearance 0))
		(min_thickness 0.25)
		(keepout (tracks not_allowed) (vias not_allowed) (pads allowed) (copperpour not_allowed) (footprints allowed))
		(fill (thermal_gap 0.5) (thermal_bridge_width 0.5))
		(polygon (pts (xy 196 185) (xy 210 185) (xy 210 195) (xy 196 195))))''',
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
    open(sys.argv[1], 'w').write(board())
