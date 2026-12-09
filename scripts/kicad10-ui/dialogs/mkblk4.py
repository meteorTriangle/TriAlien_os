# rec-pcb45 apply4 的輸入：區塊 blk4（P1、P2、微孔，沒有群組）與板子（pcb44 anchor 的 blk3 群組改成 blk4，再加一個 P2 的複本）
import re, sys, uuid, os
fix, out = sys.argv[1], sys.argv[2]
def split(t):
    return re.split(r'(?m)^(?=\t\()', t)
uid = lambda s: (re.search(r'\(uuid "([^"]*)"\)', s) or [None, None])[1]
HEAD = ('\t(version', '\t(generator', '\t(general', '\t(paper', '\t(layers', '\t(setup', '\t(title_block', '\t(embedded_fonts', '\t(property', '\t(net ')
blk2 = split(open(os.path.join(fix, 'blk2.kicad_pcb')).read())
keep = {'c1000000-0000-0000-0000-000000000010', 'c1000000-0000-0000-0000-000000000015'}
blk = [p for i, p in enumerate(blk2) if i == 0 or p.startswith(HEAD) or uid(p) in keep or (p.startswith('\t(via micro') and '(at 107 95)' in p)]
os.makedirs(os.path.join(out, 'blk4.kicad_block'), exist_ok=True)
t = ''.join(blk)
if not t.rstrip().endswith(')'): t += ')\n'
open(os.path.join(out, 'blk4.kicad_block', 'blk4.kicad_pcb'), 'w').write(t)
open(os.path.join(out, 'blk4.kicad_block', 'blk4.json'), 'w').write('{\n"description": "",\n"keywords": "",\n"fields": {}\n}')
board = split(open(os.path.join(fix, 'pcb44-anchor.kicad_pcb')).read())
p2 = [p for p in board if uid(p) == 'c1000000-0000-0000-0000-000000000015'][0]
p2c = re.sub(r'\(uuid "[^"]*"\)', lambda m: '(uuid "%s")' % uuid.uuid4(), p2, flags=0)
p2c = re.sub(r'\(uuid\n(\t+)"[^"]*"\)', lambda m: '(uuid\n%s"%s")' % (m.group(1), uuid.uuid4()), p2c)
p2c = p2c.replace('\t\t(at 99 107 90)\n', '\t\t(at 110 100 90)\n', 1)
nu = uid(p2c)
res = []
for p in board:
    if p.startswith('\t(group "blk3"'):
        res.append(p2c)
        p = p.replace('(group "blk3"', '(group "blk4"').replace('TestBlocks:blk3', 'TestBlocks:blk4').replace('(members ', '(members "%s" ' % nu)
    res.append(p)
sys.stdout.write(''.join(res))
