// 走線網路的連帶更新（net-propagate.ts）：KiCad 存出的板應該是不動點（KiCad 讀檔時已經依連接改過網路，rec-pcb30 netload），
// 所以範例板（KICAD_CORPUS/demos，有語料才跑）算出來不該有任何要改的走線或過孔。錄製的移動實驗在
// apps/pcb-editor/placement.oracle.test.ts。
import { describe, expect, it } from 'vitest';
import { BoardDoc, serialize } from '@webos/eda-core';
import { corpusRoot, fs, path } from '@webos/eda-core/testing/env';
import { setTrackNet, trackNetChanges } from './net-propagate';

const corpus = corpusRoot();

describe('track net propagation', () => {
  it('writes the net in the board’s own format', () => {
    const doc = BoardDoc.parse('(kicad_pcb (net 0 "") (net 1 "A") (net 2 "B") (segment (start 0 0) (end 1 0) (width 0.2) (layer "F.Cu") (net 1)) (segment (start 0 0) (end 1 0) (width 0.2) (layer "F.Cu") (net "A")) (via (at 0 0) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (uuid "x")))');
    const [s1, s2, v] = [...doc.root.children('segment'), doc.root.child('via')!];
    setTrackNet(doc.root, s1!, 'B');
    setTrackNet(doc.root, s2!, 'B');
    setTrackNet(doc.root, v, 'B');
    expect(serialize(s1!)).toContain('(net 2)');
    expect(serialize(s2!)).toContain('(net "B")');
    expect(serialize(v).replace(/\s+/g, ' ')).toContain('(layers "F.Cu" "B.Cu") (net "B") (uuid "x")');
  });

  it.skipIf(!corpus)('KiCad demo boards are fixed points (no track or via changes net)', () => {
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.kicad_pcb')) files.push(p);
      }
    };
    walk(path.join(corpus!, 'demos'));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const doc = BoardDoc.parse(fs.readFileSync(f, 'utf8'));
      expect(trackNetChanges(doc.root).map((c) => `${c.node.head} ${c.node.text('uuid')} → ${c.net}`), f.slice(corpus!.length + 1)).toEqual([]);
    }
  }, 120000);
});
