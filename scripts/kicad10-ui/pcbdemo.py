#!/usr/bin/env python3
# 15-B 用的小電路板（rec-pcb3.sh 與 web/packages/pcb-core/fixtures/closeup.kicad_pcb）：四層、通孔／盲孔／微孔、
# 直線與弧形走線、旋轉 90° 的封裝、背面旋轉 30° 的封裝、B.Cu 的覆銅（未填充，錄製時按 B 填充）、一條沒佈線的網路（飛線）。
# 用法：pcbdemo.py <輸出目錄>（寫 closeup.kicad_pcb 與 closeup.kicad_pro）
import os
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

n = 0


def uid() -> str:
    global n
    n += 1
    return f'(uuid "c1000000-0000-0000-0000-{n:012d}")'


def font(extra: str = '') -> str:
    return f'(effects (font (size 1 1) (thickness 0.15)){extra})'


def board() -> str:
    items = [
        f'(gr_rect (start 90 90) (end 115 112) (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts") {uid()})',
        f'(gr_text "CLOSEUP" (at 102.5 91.5 0) (layer "F.SilkS") {uid()} {font()})',
        f'(segment (start 93 95) (end 100 95) (width 0.25) (layer "F.Cu") (net "N1") {uid()})',
        f'(segment (start 100 95) (end 100 100) (width 0.5) (layer "B.Cu") (net "N1") {uid()})',
        f'(segment (start 104 95) (end 104 99) (width 0.2) (layer "In1.Cu") (net "N1") {uid()})',
        f'(arc (start 93 100) (mid 95.5 102.5) (end 98 100) (width 0.3) (layer "F.Cu") (net "N1") {uid()})',
        f'(via (at 100 95) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net "N1") {uid()})',
        f'(via blind (at 104 95) (size 0.6) (drill 0.3) (layers "F.Cu" "In1.Cu") (net "N1") {uid()})',
        f'(via micro (at 107 95) (size 0.3) (drill 0.1) (layers "F.Cu" "In1.Cu") (net "N1") {uid()})',
        # 飛線：P1.1 與 P2.1 同網路 N3，沒有走線
        f'''(footprint "T:SMD" (layer "F.Cu") {uid()} (at 95 106)
		(property "Reference" "P1" (at 0 -1.5 0) (layer "F.SilkS") {uid()} {font()})
		(property "Value" "SMD" (at 0 1.5 0) (layer "F.Fab") {uid()} {font()})
		(attr smd)
		(fp_rect (start -0.8 -0.8) (end 0.8 0.8) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd") {uid()})
		(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste") (net "N3") {uid()})
	)''',
        f'''(footprint "T:THT" (layer "F.Cu") {uid()} (at 99 107 90)
		(property "Reference" "P2" (at 0 -2.2 90) (layer "F.SilkS") {uid()} {font()})
		(property "Value" "THT" (at 0 2.2 90) (layer "F.Fab") {uid()} {font()})
		(attr through_hole)
		(fp_line (start -2 -1.2) (end 2 -1.2) (stroke (width 0.12) (type solid)) (layer "F.SilkS") {uid()})
		(pad "1" thru_hole oval (at -1 0 90) (size 1.2 2) (drill 0.8) (layers "*.Cu" "*.Mask") (net "N3") {uid()})
		(pad "2" thru_hole rect (at 1.2 0 90) (size 1.2 1.2) (drill 0.6) (layers "*.Cu" "*.Mask")  {uid()})
	)''',
        f'''(footprint "T:BACK" (layer "B.Cu") {uid()} (at 108 104 30)
		(property "Reference" "B1" (at 0 -1.8 30) (layer "B.SilkS") {uid()} {font(' (justify mirror)')})
		(property "Value" "BACK" (at 0 1.8 30) (layer "B.Fab") {uid()} {font(' (justify mirror)')})
		(attr smd)
		(fp_line (start -1.5 -1) (end 1.5 -1) (stroke (width 0.12) (type solid)) (layer "B.SilkS") {uid()})
		(pad "1" smd roundrect (at -1 0 30) (size 1.2 0.8) (layers "B.Cu" "B.Mask" "B.Paste") (roundrect_rratio 0.25) (net "N3") {uid()})
		(pad "2" smd roundrect (at 1 0 30) (size 1.2 0.8) (layers "B.Cu" "B.Mask" "B.Paste") (roundrect_rratio 0.25) (net "GND") {uid()})
	)''',
        f'''(zone (net "GND") (layer "B.Cu") {uid()} (hatch edge 0.5)
		(connect_pads (clearance 0.5))
		(min_thickness 0.25) (filled_areas_thickness no)
		(fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5))
		(polygon (pts (xy 102 99) (xy 113 99) (xy 113 110) (xy 102 110)))
	)''',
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


out = sys.argv[1]
os.makedirs(out, exist_ok=True)
open(os.path.join(out, 'closeup.kicad_pcb'), 'w').write(board())
open(os.path.join(out, 'closeup.kicad_pro'), 'w').write('{}\n')
