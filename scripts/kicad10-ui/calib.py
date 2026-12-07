#!/usr/bin/env python3
"""封裝編輯器畫面座標校準（D14-3）：自動縮放到的倍率隨封裝大小而變，所以每次實驗開啟後先截圖，
由兩個已知位置的焊盤（T2：焊盤 1 在 (-6,0)、焊盤 3 在 (0,4)，F.Cu 紅 #c83434）的重心反推 SCALE（px/mm）與原點 OX、OY。
輸出 `SCALE=… OX=… OY=…` 給 shell eval。只用標準函式庫（容器內沒有 PIL／ImageMagick convert）。"""
import struct
import sys
import zlib


def load(path):
    d = open(path, 'rb').read()
    pos = 8
    idat = b''
    while pos < len(d):
        n, = struct.unpack('>I', d[pos:pos + 4])
        t = d[pos + 4:pos + 8]
        body = d[pos + 8:pos + 8 + n]
        pos += 12 + n
        if t == b'IHDR':
            w, h, _bd, ct = struct.unpack('>IIBB', body[:10])
        elif t == b'IDAT':
            idat += body
    bpp = {2: 3, 6: 4, 0: 1}[ct]
    raw = zlib.decompress(idat)
    stride = w * bpp
    rows = []
    prev = bytearray(stride)
    i = 0
    for _ in range(h):
        f = raw[i]
        line = bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
        for x in range(stride):
            a = line[x - bpp] if x >= bpp else 0
            b = prev[x]
            c = prev[x - bpp] if x >= bpp else 0
            if f == 1:
                line[x] = (line[x] + a) & 255
            elif f == 2:
                line[x] = (line[x] + b) & 255
            elif f == 3:
                line[x] = (line[x] + ((a + b) >> 1)) & 255
            elif f == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else (b if pb <= pc else c))) & 255
        rows.append(line)
        prev = line
    return w, h, bpp, rows


def components(w, h, bpp, rows, x0, y0, x1, y1, rgb, tol=6):
    seen = set()
    out = []
    for y in range(y0, y1):
        for x in range(x0, x1):
            if (x, y) in seen:
                continue
            p = rows[y][x * bpp:x * bpp + 3]
            if max(abs(p[0] - rgb[0]), abs(p[1] - rgb[1]), abs(p[2] - rgb[2])) > tol:
                continue
            stack = [(x, y)]
            seen.add((x, y))
            pts = []
            while stack:
                cx, cy = stack.pop()
                pts.append((cx, cy))
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if x0 <= nx < x1 and y0 <= ny < y1 and (nx, ny) not in seen:
                        q = rows[ny][nx * bpp:nx * bpp + 3]
                        if max(abs(q[0] - rgb[0]), abs(q[1] - rgb[1]), abs(q[2] - rgb[2])) <= tol:
                            seen.add((nx, ny))
                            stack.append((nx, ny))
            if len(pts) >= 40:
                out.append(pts)
    return out


def main():
    w, h, bpp, rows = load(sys.argv[1])
    comps = components(w, h, bpp, rows, 345, 120, 1175, 860, (0xc8, 0x34, 0x34))
    cs = []
    for pts in comps:
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        cs.append((sum(xs) / len(xs), sum(ys) / len(ys), len(pts)))
    if len(cs) < 2:
        print('echo calibration-failed >&2')
        return
    # 焊盤 1 在最左邊；焊盤 3 在最下面（焊盤 2 是通孔，紅色被孔與 B.Cu 藍色分割，面積較小或散開）
    p1 = min(cs, key=lambda c: c[0])
    p3 = max(cs, key=lambda c: c[1])
    s = ((p3[0] - p1[0]) / 6 + (p3[1] - p1[1]) / 4) / 2
    print('SCALE=%.3f OX=%.1f OY=%.1f' % (s, p3[0], p3[1] - 4 * s))


main()
