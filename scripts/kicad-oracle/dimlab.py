#!/usr/bin/env python3
# 15-D 標註（dimension）對照用的測試板（dimlab.kicad_pcb）：五種標註的各種方向、高度、字體、樣式與數值格式。
# 文字位置一律先寫 (0 0 0)（手動位置模式與引線、半徑標註另給位置），KiCad 10.0.8 讀檔時會重算文字的內容、位置與角度，
# 存出的檔就是答案：先用 pcb_edit.py 的 save 讓 KiCad 讀進來再存一次，存出的檔才是 fixture。
# 每個標註放在自己的格子裡（25 × 16 mm），互不重疊；整塊板以 (150, 150) 為中心旋轉、翻面後仍在 0–400 mm 內。
# 用法：dimlab.py <輸出.kicad_pcb>
import sys

n = 0


def uid() -> str:
    global n
    n += 1
    return f'(uuid "d1000000-0000-0000-0000-{n:012d}")'


cell = 0


def origin() -> tuple[float, float]:
    """下一個格子的左上角（12 欄）。"""
    global cell
    c, r = cell % 12, cell // 12
    cell += 1
    return 20 + c * 25, 20 + r * 16


def font(size=(1, 1), th=0.15, extra='') -> str:
    return f'(effects (font (size {size[0]:g} {size[1]:g}) (thickness {th:g})){extra})'


def fmt(units=3, uf=1, prec=4, prefix='', suffix='', override=None, suppress=False) -> str:
    s = f'(format (prefix "{prefix}") (suffix "{suffix}") (units {units}) (units_format {uf}) (precision {prec})'
    if override is not None:
        s += f' (override_value "{override}")'
    if suppress:
        s += ' (suppress_zeroes yes)'
    return s + ')'


def style(th=0.1, mode=0, arrow='outward', ext_h=0.58642, ext_off=0.5, aligned='yes', frame=None) -> str:
    s = f'(style (thickness {th:g}) (arrow_length 1.27) (text_position_mode {mode}) (arrow_direction {arrow})'
    if ext_h is not None:
        s += f' (extension_height {ext_h:g})'
    if frame is not None:
        s += f' (text_frame {frame})'
    s += f' (extension_offset {ext_off:g})'
    if aligned is not None:
        s += f' (keep_text_aligned {aligned})'
    return s + ')'


def linear(kind, d, h, layer='Dwgs.User', size=(1, 1), th=0.15, orient=None, text_at=(0, 0, 0), extra_font='', **kw):
    """aligned／orthogonal：起點在格子內 (6, 8)，終點＝起點＋d。kw 分給 fmt／style。"""
    x0, y0 = origin()
    sx, sy = x0 + 6, y0 + 8
    if d[0] < 0:
        sx += 12
    if d[1] < 0:
        sy += 4
    fk = {k: v for k, v in kw.items() if k in ('units', 'uf', 'prec', 'prefix', 'suffix', 'override', 'suppress')}
    sk = {k: v for k, v in kw.items() if k in ('mode', 'arrow', 'ext_h', 'ext_off', 'aligned')}
    o = f' (orientation {orient})' if orient is not None else ''
    tx, ty, ta = text_at
    return f'''(dimension (type {kind}) (layer "{layer}") {uid()} (pts (xy {sx:g} {sy:g}) (xy {sx + d[0]:g} {sy + d[1]:g})) (height {h:g}){o}
		{fmt(**fk)}
		{style(th=kw.get('lth', 0.1), **sk)}
		(gr_text "x" (at {tx:g} {ty:g} {ta:g}) (layer "{layer}") {uid()} {font(size, th, extra_font)}))'''


def aligned(d, h, **kw):
    return linear('aligned', d, h, **kw)


def ortho(d, h, orient, **kw):
    return linear('orthogonal', d, h, orient=orient, **kw)


def center(r, layer='Dwgs.User', th=0.1, ext_off=0):
    x0, y0 = origin()
    cx, cy = x0 + 12, y0 + 8
    return f'''(dimension (type center) (layer "{layer}") {uid()} (pts (xy {cx:g} {cy:g}) (xy {cx + r[0]:g} {cy + r[1]:g}))
		(style (thickness {th:g}) (arrow_length 1.27) (text_position_mode 0) (arrow_direction outward) (extension_offset {ext_off:g}) (keep_text_aligned yes)))'''


def radial(r, leader, text_dx, text_dy, mode=0, layer='Dwgs.User', size=(1, 1), prefix='R ', aligned='no', units=3, uf=1, prec=4):
    x0, y0 = origin()
    cx, cy = x0 + 8, y0 + 8
    return f'''(dimension (type radial) (layer "{layer}") {uid()} (pts (xy {cx:g} {cy:g}) (xy {cx + r[0]:g} {cy + r[1]:g})) (leader_length {leader:g})
		{fmt(units=units, uf=uf, prec=prec, prefix=prefix)}
		{style(mode=mode, ext_h=None, aligned=aligned)}
		(gr_text "x" (at {cx + text_dx:g} {cy + text_dy:g} 0) (layer "{layer}") {uid()} {font(size)}))'''


def leader(d, text_dx, text_dy, frame=1, text='NOTE', layer='Dwgs.User', size=(1, 1), mode=0):
    x0, y0 = origin()
    sx, sy = x0 + 6, y0 + 10
    return f'''(dimension (type leader) (layer "{layer}") {uid()} (pts (xy {sx:g} {sy:g}) (xy {sx + d[0]:g} {sy + d[1]:g}))
		{fmt(units=0, uf=0, override=text)}
		{style(mode=mode, ext_h=None, aligned=None, frame=frame)}
		(gr_text "{text}" (at {sx + d[0] + text_dx:g} {sy + d[1] + text_dy:g} 0) (layer "{layer}") {uid()} {font(size)}))'''


def dims() -> list[str]:
    out = []
    # 方向與高度（aligned）
    for d in [(15, 5), (10, 0), (0, 8), (-10, 0), (-8, -4), (6, -4), (0, -8), (8, 6), (-7, 5), (12, 1)]:
        for h in (3, -3):
            out.append(aligned(d, h))
    out += [aligned((10, 0), 0), aligned((10, 3), 1.5), aligned((10, 3), -0.7)]
    # 字體、線寬
    out += [aligned((10, 2), 3, size=(2, 1.5), th=0.3), aligned((10, 2), 3, size=(0.8, 1.2), th=0.1), aligned((10, 2), 3, lth=0.25),
            aligned((10, 2), -3, size=(1.5, 1.5), th=0.2), aligned((0, 8), 3, size=(2, 2), th=0.3)]
    # 文字位置模式、對齊、箭頭、延伸線
    out += [aligned((10, 2), 3, mode=1), aligned((10, 2), -3, mode=1), aligned((10, 2), 3, mode=2, text_at=(30, 40, 20)),
            aligned((10, 2), 3, aligned='no'), aligned((0, 8), 3, aligned='no'), aligned((-8, -4), 3, aligned='no'),
            aligned((10, 2), 3, arrow='inward'), aligned((10, 2), 3, ext_off=1, ext_h=1.2)]
    # 數值格式
    for u, uf in [(0, 0), (0, 1), (0, 2), (1, 1), (2, 1), (2, 2), (3, 0), (3, 2)]:
        out.append(aligned((12.7, 0), 3, units=u, uf=uf))
    for p in range(10):
        out.append(aligned((12.3456789, 0), 3, prec=p))
    for p in (4, 7):
        out.append(aligned((12.3456789, 0), 3, prec=p, units=0))
    out += [aligned((10, 0), 3, suppress=True), aligned((12.5, 0), 3, suppress=True, prec=3), aligned((10, 0), 3, prefix='L=', suffix=' typ'),
            aligned((10, 0), 3, override='OVR'), aligned((10, 0), 3, override='OVR', prefix='<', suffix='>')]
    # 層：絲印、背面
    out += [aligned((10, 2), 3, layer='F.SilkS'), aligned((10, 2), 3, layer='B.SilkS', extra_font=' (justify mirror)'),
            aligned((10, 2), -3, layer='B.Fab', extra_font=' (justify mirror)')]
    # 正交
    for d in [(10, 6), (-10, 6), (10, -6), (6, 10)]:
        for h in (4, -4):
            for o in (0, 1):
                out.append(ortho(d, h, o))
    out += [ortho((10, 6), -4, 0, aligned='no'), ortho((10, 6), -4, 1, aligned='no'), ortho((10, 6), -4, 1, mode=1), ortho((10, 6), 4, 0, size=(2, 1.5), th=0.3)]
    # 中心標記
    out += [center((2, 0)), center((0, 3)), center((2, 2)), center((-1.5, 0.5), th=0.2), center((2, 0), ext_off=0.5)]
    # 半徑
    out += [radial((3, 2), 3, 6, -4), radial((3, 0), 2, 5, 0), radial((0, -3), 3, -6, -5), radial((-2, 2), 0, -4, 4), radial((3, 2), 3, 6, -4, mode=2),
            radial((3, 2), 3, 6, -4, aligned='yes'), radial((3, 2), 3, 0, 0), radial((3, 2), 3, 6, -4, size=(2, 1.5))]
    # 引線
    out += [leader((5, -4), 5, 0), leader((5, -4), 5, 0, frame=0), leader((5, -4), 5, 0, frame=2), leader((-5, -4), -5, 0),
            leader((5, 4), 5, 0), leader((5, -4), 5, 0, text='TWO\\nLINES'), leader((5, -4), 2, -2), leader((0, -6), 0, -3, size=(2, 1.5))]
    return out


def board() -> str:
    body = '\n\t'.join([f'(gr_rect (start 10 10) (end 330 330) (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts") {uid()})'] + dims())
    return f'''(kicad_pcb
	(version 20260206)
	(generator "pcbnew")
	(generator_version "10.0")
	(general (thickness 1.6) (legacy_teardrops no))
	(paper "A3")
	(layers
		(0 "F.Cu" signal)
		(2 "B.Cu" signal)
		(5 "F.SilkS" user "F.Silkscreen")
		(7 "B.SilkS" user "B.Silkscreen")
		(17 "Dwgs.User" user "User.Drawings")
		(19 "Cmts.User" user "User.Comments")
		(25 "Edge.Cuts" user)
		(35 "F.Fab" user)
		(33 "B.Fab" user)
	)
	(setup (pad_to_mask_clearance 0))
	{body}
)
'''


if __name__ == '__main__':
    open(sys.argv[1], 'w').write(board())
