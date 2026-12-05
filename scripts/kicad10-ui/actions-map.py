#!/usr/bin/env python3
"""actions.sh 的輔助程式。

  actions-map.py seed <default.hotkeys> <輸出 seed>
      每個動作一組獨特的（快捷鍵、替代鍵）。
  actions-map.py map <default.hotkeys> <seed> <清單> <actions.tsv> <readonly.tsv>
      以按鍵反查清單每一列的動作，輸出「動作名稱 TAB 區段 TAB 顯示名稱 TAB 說明」（依動作名稱排序；
      清單中沒有的動作＝KiCad 沒有給顯示名稱的內部動作，區段與名稱留空）。
      清單中不能修改的列（Close、Quit、Gestures 區段：沒有替代鍵，也不在 seed 中）另外寫到 readonly.tsv，依清單順序。
"""
import sys

MODS = ['', 'Ctrl+', 'Alt+', 'Shift+', 'Ctrl+Alt+', 'Ctrl+Shift+', 'Alt+Shift+', 'Ctrl+Alt+Shift+']
KEYS = [chr(c) for c in range(65, 91)] + [str(d) for d in range(10)] + [f'F{i}' for i in range(1, 13)]
COMBOS = [m + k for m in MODS for k in KEYS]


def ids_of(path):
    return [l.split('\t')[0] for l in open(path, encoding='utf-8') if l.strip()]


def norm(k):
    parts = k.split('+')
    return '+'.join(sorted(parts[:-1]) + parts[-1:])


def seed(default, out):
    ids = ids_of(default)
    assert len(ids) <= len(COMBOS) * len(COMBOS)
    with open(out, 'w', encoding='utf-8') as f:
        for i, a in enumerate(ids):
            f.write(f'{a}\t{COMBOS[i % len(COMBOS)]}\t{COMBOS[i // len(COMBOS)]}\n')


def mapping(default, seedf, listf, out, readonly_out):
    by_keys = {}
    for l in open(seedf, encoding='utf-8'):
        a, k, alt = l.rstrip('\n').split('\t')
        by_keys[(norm(k), norm(alt))] = a
    rows = {}
    readonly = []
    section = ''
    for l in open(listf, encoding='utf-8'):
        l = l.rstrip('\n')
        if l.startswith('# '):
            section = l[2:]
            continue
        cmd, key, alt, desc = (l.split('\t') + ['', '', '', ''])[:4]
        a = by_keys.get((norm(key), norm(alt))) if alt else None
        if a is None:
            if alt and section != 'Gestures':
                raise SystemExit(f'找不到按鍵對應的動作：{l}')
            readonly.append((section, cmd, key, alt))
            continue
        if a in rows:
            raise SystemExit(f'重複：{a}')
        rows[a] = (section, cmd, desc)
    with open(out, 'w', encoding='utf-8') as f:
        f.write('# 由 scripts/kicad10-ui/actions.sh 從 KiCad 10.0.8 的「偏好設定 → Hotkeys」產生，請勿手動編輯。\n')
        f.write('# 動作名稱\t區段\t顯示名稱\t說明（區段與名稱空白＝KiCad 不列在快捷鍵清單中的內部動作）\n')
        for a in ids_of(default):
            s, c, d = rows.get(a, ('', '', ''))
            f.write(f'{a}\t{s}\t{c}\t{d}\n')
    with open(readonly_out, 'w', encoding='utf-8') as f:
        f.write('# 由 scripts/kicad10-ui/actions.sh 產生，請勿手動編輯。KiCad 快捷鍵清單中不能修改的列（依清單順序）。\n')
        f.write('# 區段\t指令\t按鍵\t替代鍵\n')
        for r in readonly:
            f.write('\t'.join(r) + '\n')
    print(f'{len(rows)} 個動作有顯示名稱，{len(ids_of(default)) - len(rows)} 個內部動作', file=sys.stderr)


if __name__ == '__main__':
    if sys.argv[1] == 'seed':
        seed(*sys.argv[2:4])
    else:
        mapping(*sys.argv[2:7])
