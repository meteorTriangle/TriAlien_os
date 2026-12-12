#!/usr/bin/env python3
# 15-I 手動佈線錄製用的小電路板（rec-pcb52.sh）：外框和 closeup 板相同（90,90–115,112，Home 之後的螢幕座標換算沿用
# pcbdraw-lib.sh），兩層，沒有走線。
#   U1（F.Cu 的 SMD，4 腳在 X=93，Y=94／96／98／100）、J1（通孔，(110,94)、(110,100)、(110,103)）、
#   B1（B.Cu 的 SMD，(106,107)）。網路：N1＝U1.1–J1.1（水平）、N2＝U1.2–J1.2（斜）、N3＝U1.3–B1.1（要換層）、
#   N4＝U1.4–J1.3（中途點擊、雙擊、Esc 的實驗）。空白處：(96～104, 108～110)。
# 用法：routedemo.py <輸出目錄> [rules]（寫 closeup.kicad_pcb 與 closeup.kicad_pro；rules：專案檔加預定義線寬 0.5 mm、
# 過孔 0.8／0.4，與 N1 指定的 Power 類別（間距 0.3、線寬 0.4、過孔 0.8／0.4），rec-pcb54 用）
# Phase 16 加了三種板（第三個參數，外框與螢幕座標換算都和 closeup 相同）：
#   obst：三條「起點 → 終點」的通道，中間放障礙物（Highlight collisions、walkaround、shove 用）。
#     通道 1（Y=93）：S1.1 (92.5,93) → T1.1 (112.5,93)，網路 A；中間是別的網路 X1 的通孔焊盤 P1 (102.5,93)
#       （rules 時 X1 是 Power 類別，間距 0.3，量靠近別的類別時的 Min Clearance）。
#     通道 2（Y=102）：S2.1 (92.5,102) → T2.1 (112.5,102)，網路 B；中間是 U2 的一排 6 個 SMD 焊盤（X=102.5，
#       Y 98.825～105.175，間距 1.27，焊盤 1.5×0.9，彼此的空隙 0.37 mm，0.2 mm 的線穿不過去），網路 X2～X7。
#     通道 3（Y=108）：S3.1 (92.5,108) → T3.1 (112.5,108)，網路 C；中間是網路 Y 的直立走線 (100,106.5)–(100,110.5)
#       與網路 Z 的過孔 (106,108)。
#   quad：四層板（F.Cu、In1.Cu、In2.Cu、B.Cu），盲埋孔、微孔與換層用：
#     V1：F 面 SMD (92.5,95) → B 面 SMD (112.5,95)；V2：F 面 SMD (92.5,100) → 通孔 (112.5,100)；
#     V3：F 面 SMD (92.5,105) → In1／In2 只能經通孔焊盤到達的通孔 (112.5,105)；另有通孔 H1 (102.5,108) 網路 V4 當障礙。
#   diff：差分對：D_P／D_N（S4 (92.5,96)／(92.5,97) → T4 (112.5,96)／(112.5,97)）、E+／E−（S5 (92.5,103)／(92.5,104)
#     → T5 (112.5,103)／(112.5,104)，中間有網路 X8 的焊盤 P8 (102.5,103.5) 擋住）；rules 時 E+／E− 是 HS 類別
#     （差分線寬 0.15、間距 0.2）。
#   obst zone（16-B，rec-pcb59）：obst 再加一塊網路 GND 的 F.Cu 覆銅（(95,91)–(99,95)，已填滿），在通道 1 上，
#     看佈線時別的網路的覆銅填充算不算障礙物。
#   quad six（16-E，rec-pcb63）：同 quad，但是六層（In1～In4）。
#   sizes（16-D，配 rules）：預定義線寬 0.25／0.5／0.8、過孔 0.8/0.4、1.0/0.5。
#   routed（16-G，rec-pcb65，closeup 板）：四個網路先佈好：N1 三段共線 (93,94)→(98,94)→(103,94)→(110,94)；N2 (93,96)→(106,96)→
#     (110,100)；N3 F 面 (93,98)→(97,98)→(103,104)、過孔 (103,104)、B 面 (103,104)→(106,107)；N4 (93,100)→(96,103)→(110,103)。
#   routed dirty（16-G，Cleanup Tracks & Vias）：再加 N2 的懸空短線 (100,96)→(100,98)、N1 重複的一段 (98,94)→(103,94)、N4 上只接
#     一層的過孔 (100,103)、N3 重疊的第二個過孔 (103,104)、J1.3 焊盤裡的短線 (109.7,103)→(110.3,103)（N4）、接到別的網路的
#     N2 短線 (106,96)→(106,94)（碰到 N1）。
#   routed drag（16-H，rec-pcb67，拖曳）：同 routed，但 N3 改成 F 面 (93,98)→(97,98)→(99,100)、過孔 (99,100)、B 面 →(106,107)
#     （routed 的 N3 斜線在 (102,103) 和 N4 交叉，拖曳實驗要一塊沒有短路的板子）。
#   shove（16-I，rec-pcb69，推擠）：見 board_shove()；shove stop 在匯流排下面加一個焊盤。
#   tune（16-K／16-L，長度調校）：見 board_tune()；已經佈好的單線與差分對。
#   tune tprof（16-M，配 rules）：再加 L3（A3 (92.5,91.5) → B3 (112.5,91.5)，F 面 → 過孔 (100,91.5) → B 面 → 過孔 (105,91.5) → F 面），
#     .kicad_pro 加調校設定檔 FAST（F.Cu 70 ps/cm、B.Cu 60 ps/cm、線寬 0.2，過孔 10 ps/cm），Default 類別指定 FAST。
#     tpvia：FAST 再加過孔覆寫 F.Cu→B.Cu 5 ps。
# 例：routedemo.py /tmp/x rules obst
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


LAYERS_QUAD = LAYERS.replace('\t\t(2 "B.Cu" signal)\n', '\t\t(4 "In1.Cu" signal)\n\t\t(6 "In2.Cu" signal)\n\t\t(2 "B.Cu" signal)\n')
LAYERS_SIX = LAYERS.replace('\t\t(2 "B.Cu" signal)\n', ''.join(f'\t\t({4 + 2 * i} "In{i + 1}.Cu" signal)\n' for i in range(4)) + '\t\t(2 "B.Cu" signal)\n')


def fp(ref: str, value: str, at: tuple, pads: list, layer: str = 'F.Cu', ref_at: str = '0 -2 0') -> str:
    """單純的封裝：pads 是 (編號, 相對 x, 相對 y, 網路, 種類, 寬, 高)，種類 smd／tht（圓形通孔，鑽孔是寬的一半）。"""
    back = layer == 'B.Cu'
    side = 'B' if back else 'F'
    mirror = ' (justify mirror)' if back else ''
    out = []
    xs = [p[1] for p in pads]
    ys = [p[2] for p in pads]
    for num, x, y, net, kind, w, h in pads:
        if kind == 'smd':
            out.append(f'(pad "{num}" smd rect (at {x} {y}) (size {w} {h}) (layers "{side}.Cu" "{side}.Mask" "{side}.Paste") (net "{net}") {uid()})')
        else:
            out.append(f'(pad "{num}" thru_hole circle (at {x} {y}) (size {w} {h}) (drill {w / 2:g}) (layers "*.Cu" "*.Mask") (net "{net}") {uid()})')
    cx0, cy0 = min(xs) - 1, min(ys) - 1
    cx1, cy1 = max(xs) + 1, max(ys) + 1
    pads_text = '\n\t\t'.join(out)
    return f'''(footprint "T:{value}" (layer "{layer}") {uid()} (at {at[0]} {at[1]})
\t\t(property "Reference" "{ref}" (at {ref_at}) (layer "{side}.SilkS") {uid()} {font(mirror)})
\t\t(property "Value" "{value}" (at 0 2 0) (layer "{side}.Fab") (hide yes) {uid()} {font(mirror)})
\t\t(attr {'smd' if all(p[4] == 'smd' for p in pads) else 'through_hole'})
\t\t(fp_rect (start {cx0:g} {cy0:g}) (end {cx1:g} {cy1:g}) (stroke (width 0.05) (type solid)) (fill no) (layer "{side}.CrtYd") {uid()})
\t\t{pads_text}
\t)'''


def wrap(items: list, layers: str = LAYERS) -> str:
    body = '\n\t'.join([f'(gr_rect (start 90 90) (end 115 112) (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts") {uid()})'] + items)
    return f'''(kicad_pcb
\t(version 20260206)
\t(generator "pcbnew")
\t(generator_version "10.0")
\t(general (thickness 1.6) (legacy_teardrops no))
\t(paper "A4")
{layers}
\t(setup (pad_to_mask_clearance 0))
\t{body}
)
'''


def smd1(ref, x, y, net, layer='F.Cu'):
    return fp(ref, 'PAD1', (x, y), [(1, 0, 0, net, 'smd', 1.2, 0.8)], layer)


def tht1(ref, x, y, net, d=1.6):
    return fp(ref, 'HOLE1', (x, y), [(1, 0, 0, net, 'tht', d, d)])


ZONE = '''(zone (net "GND") (layer "F.Cu") {u} (hatch edge 0.5) (connect_pads (clearance 0.5)) (min_thickness 0.25)
		(fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5) (island_removal_mode 0))
		(polygon (pts (xy 95 91) (xy 99 91) (xy 99 95) (xy 95 95)))
		(filled_polygon (layer "F.Cu") (pts (xy 95 91) (xy 99 91) (xy 99 95) (xy 95 95))))'''


def board_obst() -> str:
    row = [(i + 1, 0, round(-3.175 + i * 1.27, 3), f'X{i + 2}', 'smd', 1.5, 0.9) for i in range(6)]
    zone = [ZONE.format(u=uid())] if 'zone' in args else []
    return wrap(zone + [
        smd1('S1', 92.5, 93, 'A'), tht1('T1', 112.5, 93, 'A'), tht1('P1', 102.5, 93, 'X1'),
        smd1('S2', 92.5, 102, 'B'), tht1('T2', 112.5, 102, 'B'), fp('U2', 'ROW6', (102.5, 102), row, ref_at='-2 -4.5 0'),
        smd1('S3', 92.5, 108, 'C'), tht1('T3', 112.5, 108, 'C'),
        f'(segment (start 100 106.5) (end 100 110.5) (width 0.2) (layer "F.Cu") (net "Y") {uid()})',
        f'(via (at 106 108) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "Z") {uid()})',
    ])


def board_quad() -> str:
    return wrap([
        smd1('S1', 92.5, 95, 'V1'), smd1('T1', 112.5, 95, 'V1', 'B.Cu'),
        smd1('S2', 92.5, 100, 'V2'), tht1('T2', 112.5, 100, 'V2'),
        smd1('S3', 92.5, 105, 'V3'), tht1('T3', 112.5, 105, 'V3'),
        tht1('H1', 102.5, 108, 'V4'),
    ], LAYERS_SIX if 'six' in args else LAYERS_QUAD)


def board_diff() -> str:
    pair = lambda p, n: [(1, 0, 0, p, 'smd', 1.2, 0.6), (2, 0, 1, n, 'smd', 1.2, 0.6)]
    return wrap([
        fp('S4', 'PAIR', (92.5, 96), pair('D_P', 'D_N')), fp('T4', 'PAIR', (112.5, 96), pair('D_P', 'D_N')),
        fp('S5', 'PAIR', (92.5, 103), pair('E+', 'E-')), fp('T5', 'PAIR', (112.5, 103), pair('E+', 'E-')),
        tht1('P8', 102.5, 103.5, 'X8'),
    ])


def board_shove() -> str:
    # 16-I：A1 (92.5,96.5) → A2 (112.5,96.5) 網路 A；下面三條 U 形的匯流排 P1／P2／P3（水平段 y=96.6、97.0、97.4，間距 0.4＝
    # 線寬 0.2＋間距 0.2，剛好不碰；兩頭往下到 y=100、懸空）；沿 y=96.5 佈 A 會把 P1 推下 0.3、P2、P3 跟著推。
    # 網路 V 的獨立過孔 (102,94.6)（沿 y=95 佈線會碰到）；網路 X 的焊盤 (102,93.2)（沿 y=93.5 佈線會碰到）；
    # 網路 Q 的懸空走線 (99,95.5)-(106,95.5)（拖它往下推匯流排）。stop：匯流排下面再加網路 Y 的焊盤 (102,98.1)（1.0×0.4，
    # 上緣 97.9，P3 只能推到 97.6）。
    bus = []
    for k, net in enumerate(('P1', 'P2', 'P3')):
        y = round(96.6 + 0.4 * k, 1)
        xl, xr = round(97 + 0.4 * k, 1), round(108 - 0.4 * k, 1)
        bus += [seg((xl, 100), (xl, y), net), seg((xl, y), (xr, y), net), seg((xr, y), (xr, 100), net)]
    # via=<y>：過孔改放在 (102,y)；noq：不放 Q（16-I 推過孔的量）
    extra = [fp('Y1', 'PADY', (102, 98.1), [(1, 0, 0, 'Y', 'smd', 1.0, 0.4)])] if 'stop' in args else []
    vy = next((a[4:] for a in args if a.startswith('via=')), '94.6')
    q = [] if 'noq' in args else [seg((99, 95.5), (106, 95.5), 'Q')]
    return wrap([
        smd1('A1', 92.5, 96.5, 'A'), smd1('A2', 112.5, 96.5, 'A'),
        *bus,
        f'(via (at 102 {vy}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "V") {uid()})',
        fp('X1', 'PADX', (102, 93.2), [(1, 0, 0, 'X', 'smd', 1.0, 0.6)]),
        *q,
        *extra,
    ])


def board_tune() -> str:
    # 16-K／16-L：L1 直線 A1 (92.5,94) → B1 (112.5,94)，長 20；L2 有轉角 A2 (92.5,100) → (104,100) → (107,103) → B2 (112.5,103)；
    # 差分對 K_P／K_N S6 (92.5,106.5)／(92.5,107.5) → T6 (112.5,…)，照 KiCad 的出焊盤（直走 0.900001 再 45° 收到間距 0.25），
    # 平行段 y=106.775／107.225；差分對 M_P／M_N S7 (92.5,110)／(92.5,111) → T7 的 M_N 往左移 1 mm，M_N 短 1 mm（偏移調校用）。
    pair = lambda p, n, dx=0: [(1, 0, 0, p, 'smd', 1.2, 0.6), (2, dx, 1, n, 'smd', 1.2, 0.6)]

    def dp(net, y0, y1, x1):
        # 從 (92.5,y0) 出焊盤收到 y1，平行到 x1 − 1.175，再收回 y0 進 (x1,y0)
        a = 93.400001
        b = round(x1 - 1.175, 6)
        return [seg((92.5, y0), (a, y0), net), seg((a, y0), (93.675001, y1), net), seg((93.675001, y1), (b, y1), net),
                seg((b, y1), (round(x1 - 0.900001, 6), y0), net), seg((round(x1 - 0.900001, 6), y0), (x1, y0), net)]
    return wrap([
        smd1('A1', 92.5, 94, 'L1'), smd1('B1', 112.5, 94, 'L1'), seg((92.5, 94), (112.5, 94), 'L1'),
        smd1('A2', 92.5, 100, 'L2'), smd1('B2', 112.5, 103, 'L2'),
        seg((92.5, 100), (104, 100), 'L2'), seg((104, 100), (107, 103), 'L2'), seg((107, 103), (112.5, 103), 'L2'),
        fp('S6', 'PAIR', (92.5, 106.5), pair('K_P', 'K_N')), fp('T6', 'PAIR', (112.5, 106.5), pair('K_P', 'K_N')),
        *dp('K_P', 106.5, 106.775, 112.5), *dp('K_N', 107.5, 107.225, 112.5),
        fp('S7', 'PAIR', (92.5, 110), pair('M_P', 'M_N')), fp('T7', 'PAIR', (112.5, 110), pair('M_P', 'M_N', -1)),
        *dp('M_P', 110, 110.275, 112.5), *dp('M_N', 111, 110.725, 111.5),
    ] + ([
        smd1('A3', 92.5, 91.5, 'L3'), smd1('B3', 112.5, 91.5, 'L3'),
        seg((92.5, 91.5), (100, 91.5), 'L3'), via((100, 91.5), 'L3'), seg((100, 91.5), (105, 91.5), 'L3', 'B.Cu'),
        via((105, 91.5), 'L3'), seg((105, 91.5), (112.5, 91.5), 'L3'),
    ] if 'tprof' in args else []))


def seg(a, b, net, layer='F.Cu'):
    return f'(segment (start {a[0]} {a[1]}) (end {b[0]} {b[1]}) (width 0.2) (layer "{layer}") (net "{net}") {uid()})'


def via(at, net):
    return f'(via (at {at[0]} {at[1]}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "{net}") {uid()})'


def routed_items() -> list:
    n3 = [seg((93, 98), (97, 98), 'N3'), seg((97, 98), (103, 104), 'N3'), via((103, 104), 'N3'), seg((103, 104), (106, 107), 'N3', 'B.Cu')]
    if 'drag' in args:
        n3 = [seg((93, 98), (97, 98), 'N3'), seg((97, 98), (99, 100), 'N3'), via((99, 100), 'N3'), seg((99, 100), (106, 107), 'N3', 'B.Cu')]
    items = [
        seg((93, 94), (98, 94), 'N1'), seg((98, 94), (103, 94), 'N1'), seg((103, 94), (110, 94), 'N1'),
        seg((93, 96), (106, 96), 'N2'), seg((106, 96), (110, 100), 'N2'),
        *n3,
        seg((93, 100), (96, 103), 'N4'), seg((96, 103), (110, 103), 'N4'),
    ]
    if 'dirty' in args:
        items += [
            seg((100, 96), (100, 98), 'N2'), seg((98, 94), (103, 94), 'N1'), via((100, 103), 'N4'), via((103, 104), 'N3'),
            seg((109.7, 103), (110.3, 103), 'N4'), seg((106, 96), (106, 94), 'N2'),
        ]
    return items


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
    if 'routed' in args:
        items += routed_items()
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
args = set(sys.argv[2:])
kind = next((k for k in ('obst', 'quad', 'diff', 'shove', 'tune') if k in args), 'closeup')
os.makedirs(out, exist_ok=True)
open(os.path.join(out, 'closeup.kicad_pcb'), 'w').write({'closeup': board, 'obst': board_obst, 'quad': board_quad, 'diff': board_diff, 'shove': board_shove, 'tune': board_tune}[kind]())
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
# 各種板子的網路類別：closeup 的 N1、obst 的 X1 是 Power；diff 的 E+／E− 是 HS（差分線寬 0.15、間距 0.2）
HS = ('      {"name": "HS", "clearance": 0.2, "track_width": 0.2, "via_diameter": 0.6, "via_drill": 0.3, "microvia_diameter": 0.3, "microvia_drill": 0.1,\n'
      '       "diff_pair_width": 0.15, "diff_pair_gap": 0.2, "diff_pair_via_gap": 0.25, "wire_width": 6, "bus_width": 12, "line_style": 0, "priority": 1,\n'
      '       "pcb_color": "rgba(0, 0, 0, 0.000)", "schematic_color": "rgba(0, 0, 0, 0.000)"},\n')
ASSIGN = {'closeup': '{"N1": "Power"}', 'obst': '{"X1": "Power"}', 'quad': '{}', 'diff': '{"E+": "HS", "E-": "HS"}', 'shove': '{}', 'tune': '{}'}[kind]
pro = PRO_RULES.replace('"netclass_assignments": {"N1": "Power"}', f'"netclass_assignments": {ASSIGN}')
if kind == 'diff':
    pro = pro.replace('    "classes": [\n', '    "classes": [\n' + HS)
# sizes（16-D）：預定義尺寸多幾個，看 W／Shift+W、'／\ 循環到頭時怎麼辦
if 'sizes' in args:
    pro = pro.replace('"track_widths": [0.0, 0.5], "via_dimensions": [{"diameter": 0.0, "drill": 0.0}, {"diameter": 0.8, "drill": 0.4}]',
                      '"track_widths": [0.0, 0.25, 0.5, 0.8], "via_dimensions": [{"diameter": 0.0, "drill": 0.0}, {"diameter": 0.8, "drill": 0.4}, {"diameter": 1.0, "drill": 0.5}]')
# tprof（16-M）：調校設定檔 FAST，Default 類別指定 FAST
if 'tprof' in args:
    import json
    d = json.loads(pro)
    entry = lambda sig, top, bot, delay: {'bottom_reference_layer': bot, 'delay': delay, 'diff_pair_gap': 0, 'signal_layer': sig,
                                          'top_reference_layer': top, 'width': 200000}
    prof = {'enable_time_domain_tuning': True, 'layer_entries': [entry('F.Cu', 'UNDEFINED', 'B.Cu', 7000000), entry('B.Cu', 'F.Cu', 'UNDEFINED', 6000000)],
            'profile_name': 'FAST', 'target_impedance': 0.0, 'type': 0, 'via_overrides': [], 'via_prop_delay': 1000000}
    if 'tpvia' in args:
        prof['via_overrides'] = [{'delay': 5000000, 'signal_layer_from': 'F.Cu', 'signal_layer_to': 'B.Cu', 'via_layer_from': 'F.Cu', 'via_layer_to': 'B.Cu'}]
    d['tuning_profiles'] = {'meta': {'version': 0}, 'tuning_profiles_impedance_geometric': [prof]}
    for c in d['net_settings']['classes']:
        c['tuning_profile'] = 'FAST' if c['name'] == 'Default' else ''
    # net_settings 的版本要是 5：KiCad 讀到 4 時移轉會清掉 tuning_profile（kicad-cli 的延遲變成 0.00 ps）
    d['net_settings']['meta']['version'] = 5
    pro = json.dumps(d, indent=2) + '\n'
rules = 'rules' in args
open(os.path.join(out, 'closeup.kicad_pro'), 'w').write(pro if rules else '{}\n')
