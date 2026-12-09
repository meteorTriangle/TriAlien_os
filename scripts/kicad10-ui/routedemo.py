#!/usr/bin/env python3
# 15-I 手動佈線錄製用的小電路板（rec-pcb52.sh）：外框和 closeup 板相同（90,90–115,112，Home 之後的螢幕座標換算沿用
# pcbdraw-lib.sh），兩層，沒有走線。
#   U1（F.Cu 的 SMD，4 腳在 X=93，Y=94／96／98／100）、J1（通孔，(110,94)、(110,100)、(110,103)）、
#   B1（B.Cu 的 SMD，(106,107)）。網路：N1＝U1.1–J1.1（水平）、N2＝U1.2–J1.2（斜）、N3＝U1.3–B1.1（要換層）、
#   N4＝U1.4–J1.3（中途點擊、雙擊、Esc 的實驗）。空白處：(96～104, 108～110)。
# 用法：routedemo.py <輸出目錄> [rules]（寫 closeup.kicad_pcb 與 closeup.kicad_pro；rules：專案檔加預定義線寬 0.5 mm、
# 過孔 0.8／0.4，與 N1 指定的 Power 類別（間距 0.3、線寬 0.4、過孔 0.8／0.4），rec-pcb54 用）
import os
import sys

LAYERS = '''	(layers
		(0 "F.Cu" signal)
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
    return f'(uuid "c2000000-0000-0000-0000-{n:012d}")'


def font(extra: str = '') -> str:
    return f'(effects (font (size 1 1) (thickness 0.15)){extra})'


def board() -> str:
    smd = lambda num, y, net: f'(pad "{num}" smd rect (at 0 {y}) (size 1.2 0.8) (layers "F.Cu" "F.Mask" "F.Paste") (net "{net}") {uid()})'
    tht = lambda num, y, net: f'(pad "{num}" thru_hole circle (at 0 {y}) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask") (net "{net}") {uid()})'
    items = [
        f'(gr_rect (start 90 90) (end 115 112) (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts") {uid()})',
        f'''(footprint "T:U4" (layer "F.Cu") {uid()} (at 93 97)
		(property "Reference" "U1" (at 0 -4.5 0) (layer "F.SilkS") {uid()} {font()})
		(property "Value" "U4" (at 0 4.5 0) (layer "F.Fab") {uid()} {font()})
		(attr smd)
		(fp_rect (start -1 -3.7) (end 1 3.7) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd") {uid()})
		{smd(1, -3, 'N1')}
		{smd(2, -1, 'N2')}
		{smd(3, 1, 'N3')}
		{smd(4, 3, 'N4')}
	)''',
        f'''(footprint "T:J3" (layer "F.Cu") {uid()} (at 110 97)
		(property "Reference" "J1" (at 2.5 0 90) (layer "F.SilkS") {uid()} {font()})
		(property "Value" "J3" (at -2.5 0 90) (layer "F.Fab") {uid()} {font()})
		(attr through_hole)
		(fp_rect (start -1.2 -4.2) (end 1.2 7.2) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd") {uid()})
		{tht(1, -3, 'N1')}
		{tht(2, 3, 'N2')}
		{tht(3, 6, 'N4')}
	)''',
        f'''(footprint "T:BACK1" (layer "B.Cu") {uid()} (at 106 107)
		(property "Reference" "B1" (at 0 -1.8 0) (layer "B.SilkS") {uid()} {font(' (justify mirror)')})
		(property "Value" "BACK1" (at 0 1.8 0) (layer "B.Fab") {uid()} {font(' (justify mirror)')})
		(attr smd)
		(fp_rect (start -1 -0.8) (end 1 0.8) (stroke (width 0.05) (type solid)) (fill no) (layer "B.CrtYd") {uid()})
		(pad "1" smd rect (at 0 0) (size 1.2 0.8) (layers "B.Cu" "B.Mask" "B.Paste") (net "N3") {uid()})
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
PRO_RULES = '''{
  "board": {"design_settings": {"track_widths": [0.0, 0.5], "via_dimensions": [{"diameter": 0.0, "drill": 0.0}, {"diameter": 0.8, "drill": 0.4}]}},
  "meta": {"filename": "closeup.kicad_pro", "version": 3},
  "net_settings": {
    "classes": [
      {"name": "Default", "clearance": 0.2, "track_width": 0.2, "via_diameter": 0.6, "via_drill": 0.3, "microvia_diameter": 0.3, "microvia_drill": 0.1,
       "diff_pair_width": 0.2, "diff_pair_gap": 0.25, "diff_pair_via_gap": 0.25, "wire_width": 6, "bus_width": 12, "line_style": 0, "priority": 2147483647,
       "pcb_color": "rgba(0, 0, 0, 0.000)", "schematic_color": "rgba(0, 0, 0, 0.000)"},
      {"name": "Power", "clearance": 0.3, "track_width": 0.4, "via_diameter": 0.8, "via_drill": 0.4, "microvia_diameter": 0.3, "microvia_drill": 0.1,
       "diff_pair_width": 0.2, "diff_pair_gap": 0.25, "diff_pair_via_gap": 0.25, "wire_width": 6, "bus_width": 12, "line_style": 0, "priority": 0,
       "pcb_color": "rgba(0, 0, 0, 0.000)", "schematic_color": "rgba(0, 0, 0, 0.000)"}
    ],
    "meta": {"version": 4},
    "net_colors": null,
    "netclass_assignments": {"N1": "Power"},
    "netclass_patterns": []
  }
}
'''
rules = len(sys.argv) > 2 and sys.argv[2] == 'rules'
open(os.path.join(out, 'closeup.kicad_pro'), 'w').write(PRO_RULES if rules else '{}\n')
