#!/usr/bin/env python3
# 多通道（15-H3）的標準答案：從 KiCad 10.0.8 存出的板（rec-pcb35／36 的 Generate Placement Rule Areas 與 Repeat Layout）
# 取出比對用的摘要，寫成 web/packages/pcb-core/fixtures/multichannel/kicad-answers.json.gz（multichannel.oracle.test.ts 用）。
# 板子本身有 1.9 MB，摘要只留：封裝的位置與參考編號／數值欄位、規則區的外框、走線與過孔、群組的成員。
#
# 用法：python3 scripts/kicad-oracle/mcanswers.py out.json.gz 名稱=板.kicad_pcb …
import gzip, json, re, sys

TOK = re.compile(r'\(|\)|"(?:[^"\\]|\\.)*"|[^\s()"]+')


def parse(t):
    st = [[]]
    for m in TOK.finditer(t):
        s = m.group(0)
        if s == '(':
            st.append([])
        elif s == ')':
            x = st.pop()
            st[-1].append(x)
        else:
            st[-1].append(s[1:-1] if s[0] == '"' else s)
    return st[0][0]


def kids(n, k):
    return [c for c in n if isinstance(c, list) and c and c[0] == k]


def kid(n, k):
    r = kids(n, k)
    return r[0] if r else None


def num(s):
    return float(s)


def uid(n):
    u = kid(n, 'uuid') or kid(n, 'tstamp')
    return u[1] if u else ''


def ref_of(fp):
    for p in kids(fp, 'property'):
        if p[1] == 'Reference':
            return p[2]
    return ''


def summary(path):
    b = parse(open(path, encoding='utf-8').read())
    netnames = {n[1]: n[2] for n in kids(b, 'net') if len(n) > 2}

    def net(n):
        c = kid(n, 'net')
        if not c:
            return ''
        return netnames.get(c[1], c[1]) if re.fullmatch(r'\d+', c[1]) and len(c) == 2 else (c[2] if len(c) > 2 else c[1])

    desc = {}
    fps = {}
    for fp in kids(b, 'footprint'):
        r = ref_of(fp)
        at = kid(fp, 'at')
        fields = {}
        for p in kids(fp, 'property'):
            if p[1] in ('Reference', 'Value'):
                pat = kid(p, 'at')
                fields[p[1]] = [num(x) for x in pat[1:]] + [kid(p, 'layer')[1], bool(kid(p, 'hide'))] if pat else None
        fps[r] = {'at': [num(x) for x in at[1:]], 'layer': kid(fp, 'layer')[1], 'fields': fields}
        desc[uid(fp)] = 'fp:' + r
    zones = {}
    for z in kids(b, 'zone'):
        nm = kid(z, 'name')
        name = nm[1] if nm else ''
        pl = kid(z, 'placement')
        pts = kid(kid(z, 'polygon'), 'pts')
        if name:
            zones[name] = {'pts': [[num(p[1]), num(p[2])] for p in pts[1:]], 'placement': [[c[0]] + c[1:] for c in pl[1:]] if pl else None}
        desc[uid(z)] = 'zone:' + name
    tracks = []
    for s in kids(b, 'segment'):
        st, en = kid(s, 'start'), kid(s, 'end')
        d = ['segment', kid(s, 'layer')[1], net(s), num(kid(s, 'width')[1]), num(st[1]), num(st[2]), num(en[1]), num(en[2])]
        tracks.append(d)
        desc[uid(s)] = 'segment:' + ','.join(str(x) for x in d[4:])
    for v in kids(b, 'via'):
        at = kid(v, 'at')
        d = ['via', net(v), num(kid(v, 'size')[1]), num(kid(v, 'drill')[1]), num(at[1]), num(at[2])]
        tracks.append(d)
        desc[uid(v)] = 'via:' + ','.join(str(x) for x in d[4:])
    tracks.sort(key=lambda d: json.dumps(d))
    groups = []
    for g in kids(b, 'group'):
        desc[uid(g)] = 'group'
    for g in kids(b, 'group'):
        groups.append({'name': g[1], 'members': sorted(desc.get(u, '?') for u in kid(g, 'members')[1:])})
    groups.sort(key=lambda g: json.dumps(g))
    return {'footprints': fps, 'areas': zones, 'tracks': tracks, 'groups': groups}


out = {}
for a in sys.argv[2:]:
    k, f = a.split('=', 1)
    out[k] = summary(f)
with gzip.open(sys.argv[1], 'wt', encoding='utf-8') as fp:
    json.dump(out, fp, separators=(',', ':'))
print(sys.argv[1], ', '.join(f'{k}: {len(v["footprints"])} fp, {len(v["tracks"])} tracks, {len(v["groups"])} groups' for k, v in out.items()))
