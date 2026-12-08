#!/usr/bin/env python3
# 15-C：KiCad 10.0.8 存檔時板面物件的排序規則對照板（sortlab.kicad_pcb）。
# 隨機順序、刻意讓前幾個比較條件相同的圖形、文字、標註、對位標記、覆銅、走線與封裝（含子物件），
# 讓 KiCad 讀進來再存，存出來的順序就是答案；web/packages/pcb-core/save-order.test.ts 把它打亂後用我們的排序還原比對。
# 用法：sortlab.py <輸出.kicad_pcb> [亂數種子]
import random
import sys

LAYERS = '''	(layers
		(0 "F.Cu" signal)
		(4 "In1.Cu" signal)
		(6 "In2.Cu" signal)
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

rnd = random.Random(int(sys.argv[2]) if len(sys.argv) > 2 else 1)
uuids = list(range(1, 2000))
rnd.shuffle(uuids)


def uid() -> str:
    return f'(uuid "a7000000-0000-0000-0000-{uuids.pop():012d}")'


pick = rnd.choice
XS = [100, 105, 110]
LAY = ['F.SilkS', 'Dwgs.User', 'B.Fab']


def stroke() -> str:
    return f'(stroke (width {pick([0.1, 0.15])}) (type {pick(["solid", "dash"])}))'


def shape() -> str:
    k = pick(['line', 'rect', 'circle', 'arc', 'poly', 'curve'])
    x, y = pick(XS), pick(XS)
    x2, y2 = pick(XS) + 3, pick(XS) + 2
    lay = pick(LAY)
    fill = f'(fill {pick(["no", "yes"])})'
    if k == 'line':
        return f'(gr_line (start {x} {y}) (end {x2} {y2}) {stroke()} (layer "{lay}") {uid()})'
    if k == 'rect':
        return f'(gr_rect (start {x} {y}) (end {x2} {y2}) {stroke()} {fill} (layer "{lay}") {uid()})'
    if k == 'circle':
        return f'(gr_circle (center {x} {y}) (end {x2} {y}) {stroke()} {fill} (layer "{lay}") {uid()})'
    if k == 'arc':
        return f'(gr_arc (start {x} {y}) (mid {x + 1} {y + 1}) (end {x + 2} {y}) {stroke()} (layer "{lay}") {uid()})'
    if k == 'poly':
        return f'(gr_poly (pts (xy {x} {y}) (xy {x2} {y}) (xy {x2} {y2})) {stroke()} {fill} (layer "{lay}") {uid()})'
    return f'(gr_curve (pts (xy {x} {y}) (xy {x + 1} {y - 1}) (xy {x2 - 1} {y2 + 1}) (xy {x2} {y2})) {stroke()} (layer "{lay}") {uid()})'


def text() -> str:
    t = pick(['A', 'B', 'AB'])
    x, y = pick(XS), pick(XS)
    a = pick([0, 0, 90, 180, 30])
    s = pick([1, 1.5])
    lay = pick(['F.SilkS', 'B.SilkS'])
    mir = ' (justify mirror)' if lay == 'B.SilkS' else ''
    return f'(gr_text "{t}" (at {x} {y} {a}) (layer "{lay}") {uid()} (effects (font (size {s} {s}) (thickness 0.15)){mir}))'


def target() -> str:
    return f'(target {pick(["plus", "x"])} (at {pick(XS)} {pick(XS)}) (size {pick([2, 3])}) (width 0.1) (layer "{pick(["Edge.Cuts", "Dwgs.User"])}") {uid()})'


def dim() -> str:
    x, y = pick(XS), pick(XS)
    return f'''(dimension (type aligned) (layer "{pick(["Dwgs.User", "Cmts.User"])}") {uid()} (pts (xy {x} {y}) (xy {x + pick([5, 8])} {y})) (height {pick([2, 3])})
		(format (prefix "") (suffix "") (units 3) (units_format 1) (precision 4))
		(style (thickness 0.1) (arrow_length 1.27) (text_position_mode 0) (arrow_direction outward) (extension_height 0.58642) (extension_offset 0.5) (keep_text_aligned yes))
		(gr_text "1" (at 0 0 0) (layer "Dwgs.User") {uid()} (effects (font (size 1 1) (thickness 0.15)))))'''


def zone() -> str:
    x, y = pick(XS) + 30, pick(XS)
    lay = pick(['(layer "F.Cu")', '(layer "B.Cu")', '(layers "F.Cu" "B.Cu")', '(layer "In1.Cu")'])
    pr = pick(['', '(priority 1)', '(priority 2)'])
    return f'''(zone (net "{pick(["Z1", "Z2", ""])}") {lay} {uid()} (hatch edge 0.5) {pr}
		(connect_pads (clearance 0.3)) (min_thickness 0.25) (fill (thermal_gap 0.5) (thermal_bridge_width 0.5))
		(polygon (pts (xy {x} {y}) (xy {x + 3} {y}) (xy {x + 3} {y + 2}))))'''


def track() -> str:
    k = pick(['segment', 'via', 'arc'])
    x, y = pick(XS) + 60, pick(XS)
    net = pick(['T1', 'T2', 'T3', ''])
    netf = f'(net "{net}")' if net else ''
    lay = pick(['F.Cu', 'B.Cu', 'In1.Cu', 'In2.Cu'])
    if k == 'segment':
        return f'(segment (start {x} {y}) (end {x + pick([1, 2])} {y + 1}) (width {pick([0.2, 0.25])}) (layer "{lay}") {netf} {uid()})'
    if k == 'arc':
        return f'(arc (start {x} {y}) (mid {x + 1} {y + 1}) (end {x + 2} {y}) (width 0.2) (layer "{lay}") {netf} {uid()})'
    return f'(via (at {x} {y}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") {netf} {uid()})'


def fpchild(s: str) -> str:
    k = pick(['line', 'circle', 'rect', 'text', 'pad', 'poly'])
    x, y = pick([-1, 0, 1]), pick([-1, 0, 1])
    lay = pick([f'{s}.SilkS', f'{s}.Fab', f'{s}.CrtYd'])
    if k == 'line':
        return f'(fp_line (start {x} {y}) (end {x + 1} {y + 0.5}) {stroke()} (layer "{lay}") {uid()})'
    if k == 'circle':
        return f'(fp_circle (center {x} {y}) (end {x + 0.5} {y}) {stroke()} (fill no) (layer "{lay}") {uid()})'
    if k == 'rect':
        return f'(fp_rect (start {x} {y}) (end {x + 1} {y + 1}) {stroke()} (fill no) (layer "{lay}") {uid()})'
    if k == 'poly':
        return f'(fp_poly (pts (xy {x} {y}) (xy {x + 1} {y}) (xy {x} {y + 1})) {stroke()} (fill yes) (layer "{lay}") {uid()})'
    if k == 'text':
        return f'(fp_text user "{pick(["U", "V"])}" (at {x} {y} {pick([0, 90])}) (layer "{lay}") {uid()} (effects (font (size 0.8 0.8) (thickness 0.1))))'
    num = pick(['1', '2', '10', 'A1', 'a1', 'B2', '1', '2', ''])
    t = 'np_thru_hole circle' if num == '' else pick(['smd rect', 'thru_hole circle'])
    layers = f'"{s}.Cu" "{s}.Mask"' if t.startswith('smd') else '"*.Cu" "*.Mask"'
    drill = '' if t.startswith('smd') else '(drill 0.5)'
    return f'(pad "{num}" {t} (at {x} {y}) (size 0.8 0.8) {drill} (layers {layers}) {uid()})'


def footprint() -> str:
    back = rnd.random() < 0.3
    s = 'B' if back else 'F'
    x, y = pick(XS) - 30, pick(XS)
    ref = pick(['R1', 'R2', 'C1', 'R10', 'U1'])
    kids = '\n\t\t'.join(fpchild(s) for _ in range(rnd.randint(4, 9)))
    return f'''(footprint "S:{pick(["A", "B"])}" (layer "{s}.Cu") {uid()} (at {x} {y} {pick([0, 90])})
		(property "Reference" "{ref}" (at 0 -2 0) (layer "{s}.SilkS") {uid()} (effects (font (size 1 1) (thickness 0.15))))
		(property "Value" "V" (at 0 2 0) (layer "{s}.Fab") {uid()} (effects (font (size 1 1) (thickness 0.15))))
		{kids}
	)'''


def board() -> str:
    gens = [shape] * 60 + [text] * 30 + [target] * 6 + [dim] * 6 + [zone] * 12 + [track] * 40 + [footprint] * 12
    rnd.shuffle(gens)
    items = [g() for g in gens]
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


open(sys.argv[1], 'w').write(board())
