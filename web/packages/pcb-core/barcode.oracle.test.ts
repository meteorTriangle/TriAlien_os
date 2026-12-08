// 板上條碼的幾何與 `kicad-cli pcb export svg`（KiCad 10.0.8）的比對（D15-10）：模組的位置（拉伸到 Size、繞中心轉、
// 背面先鏡射再轉）、Knockout 的外框與挖空、下方文字的位置（外框頂端在符號底下 1 mm、水平置中）。
// 條碼在 SVG 裡是 evenodd 的填色多邊形（文字也是），所以用「模組中心在不在多邊形裡」比。需要 `WEBOS_TEST_KICAD_CLI`。
import { describe, expect, it } from 'vitest';
import { fs, kicadCli, path, runKicadCli, walk, workDir } from '@webos/eda-core/testing/env';
import { BoardDoc, list, serialize, sym } from '@webos/eda-core';
import { barcodeGeometry, barcodeToBoard, readBarcode } from './barcode';

const cli = kicadCli();

interface Case {
  kind: string;
  text: string;
  w: number;
  h: number;
  a?: number;
  layer?: string;
  ecc?: string;
  th?: number;
  hide?: boolean;
  ko?: boolean;
}

const CASES: Case[] = [
  { kind: 'qr', text: 'AB12', w: 10, h: 10 },
  { kind: 'qr', text: 'AB12', w: 12, h: 8 },
  { kind: 'qr', text: 'AB12', w: 10, h: 6, a: 30 },
  { kind: 'qr', text: 'AB12', w: 10, h: 6, a: 90, layer: 'B.SilkS' },
  { kind: 'qr', text: 'AB12', w: 10, h: 10, layer: 'B.SilkS' },
  { kind: 'qr', text: 'AB12', w: 10, h: 10, ko: true },
  { kind: 'qr', text: 'AB12', w: 10, h: 10, hide: true },
  { kind: 'qr', text: 'AB12', w: 10, h: 10, th: 2 },
  { kind: 'qr', text: 'hello', w: 10, h: 10 },
  { kind: 'qr', text: 'x', w: 10, h: 10 },
  { kind: 'microqr', text: '12345', w: 10, h: 10, ecc: 'M' },
  { kind: 'datamatrix', text: 'ABC', w: 10, h: 10 },
  { kind: 'datamatrix', text: 'SN12345678', w: 16, h: 6, a: 180 },
  { kind: 'code128', text: 'ABC123', w: 20, h: 5 },
  { kind: 'code39', text: 'ABC', w: 20, h: 5, a: 270 },
];

const at = (i: number): { x: number; y: number } => ({ x: 30 + (i % 4) * 40, y: 30 + Math.floor(i / 4) * 40 });

function barcodeNodeOf(c: Case, i: number) {
  const p = at(i);
  const n = list('barcode', list('at', p.x, p.y, c.a ?? 0), list('layer', c.layer ?? 'F.SilkS'), list('size', c.w, c.h), list('text', c.text), list('text_height', c.th ?? 1), list('type', sym(c.kind)));
  if (c.kind === 'qr' || c.kind === 'microqr') n.push(list('ecc_level', sym(c.ecc ?? 'L')));
  n.push(list('hide', sym(c.hide ? 'yes' : 'no')), list('knockout', sym(c.ko ? 'yes' : 'no')), list('uuid', `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`));
  return n;
}

type Ring = [number, number][];

function rings(svg: string): Ring[] {
  const out: Ring[] = [];
  for (const m of svg.matchAll(/<path style="fill:#[0-9A-F]+; fill-opacity:[\d.]+; stroke:none;fill-rule:evenodd;"\s*d="([^"]*)"/g))
    for (const r of m[1]!.split(/(?=M)/)) {
      const pts = [...r.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((q) => [Number(q[1]), Number(q[2])] as [number, number]);
      if (pts.length > 2) out.push(pts);
    }
  return out;
}

function inside(rs: readonly Ring[], x: number, y: number): boolean {
  let c = false;
  for (const r of rs)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i]!;
      const [xj, yj] = r[j]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  return c;
}

const bbox = (rs: readonly Ring[]) => {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const r of rs)
    for (const [x, y] of r) {
      b.minX = Math.min(b.minX, x);
      b.minY = Math.min(b.minY, y);
      b.maxX = Math.max(b.maxX, x);
      b.maxY = Math.max(b.maxY, y);
    }
  return b;
};

describe.skipIf(!cli)('kicad-cli oracle: board barcodes vs pcb export svg', () => {
  const dir = workDir('pcb-barcode');
  const base = fs.readFileSync(new URL('./fixtures/edit/gui/base.kicad_pcb', import.meta.url).pathname, 'utf8');
  const doc = BoardDoc.parse(base);
  for (const fp of doc.root.children('footprint')) doc.root.remove(fp);
  const nodes = CASES.map((c, i) => barcodeNodeOf(c, i));
  const ef = doc.root.child('embedded_fonts');
  doc.root.items.splice(ef ? doc.root.items.indexOf(ef) : doc.root.items.length, 0, ...nodes);
  const svgOf = (layer: string): Ring[] => {
    const f = walk(path.join(dir, 'out'), (x) => x.endsWith(`-${layer === 'F.SilkS' ? 'F_Silkscreen' : 'B_Silkscreen'}.svg`))[0];
    return f ? rings(fs.readFileSync(f, 'utf8')) : [];
  };
  // kicad-cli 在第一個測試才跑（skipIf 的 describe 仍會執行這個函式來收集測試；沒設定 kicad-cli 時不能在這裡呼叫）
  let cache: Record<'F.SilkS' | 'B.SilkS', Ring[]> | undefined;
  const svgs = (): Record<'F.SilkS' | 'B.SilkS', Ring[]> => {
    if (!cache) {
      fs.writeFileSync(path.join(dir, 'b.kicad_pcb'), serialize(doc.root));
      runKicadCli(dir, ['pcb', 'export', 'svg', '--mode-multi', '-o', 'out', '--exclude-drawing-sheet', '--layers', 'F.SilkS,B.SilkS', 'b.kicad_pcb']);
      cache = { 'F.SilkS': svgOf('F.SilkS'), 'B.SilkS': svgOf('B.SilkS') };
    }
    return cache;
  };

  CASES.forEach((c, i) => {
    it(`${c.kind} ${JSON.stringify(c.text)} ${c.w}×${c.h}${c.a ? ` @${c.a}` : ''}${c.layer === 'B.SilkS' ? ' back' : ''}${c.ko ? ' knockout' : ''}${c.hide ? ' hidden' : ''}`, () => {
      const b = readBarcode(nodes[i]!);
      const p = at(i);
      const mine = svgs()[b.layer as 'F.SilkS'].filter((r) => r.every(([x, y]) => Math.hypot(x - p.x, y - p.y) < 18));
      expect(mine.length).toBeGreaterThan(0);
      const g = barcodeGeometry(b);
      const t = barcodeToBoard(b);
      const sym = g.symbol!;
      // 每個模組的中心：深色模組在填色裡（knockout 相反）
      let bad = 0;
      for (let r = 0; r < sym.rows; r++)
        for (let k = 0; k < sym.cols; k++) {
          const q = t({ x: -b.w / 2 + ((k + 0.5) * b.w) / sym.cols, y: -b.h / 2 + ((r + 0.5) * b.h) / sym.rows });
          if (inside(mine, q.x, q.y) !== (sym.dark[r]![k]! !== b.knockout)) bad++;
        }
      expect(bad).toBe(0);
      // 外框：knockout 的矩形，或（角度 0 時）符號加文字的外接框
      const kb = bbox(mine);
      const corners = [t({ x: g.box.minX, y: g.box.minY }), t({ x: g.box.maxX, y: g.box.minY }), t({ x: g.box.maxX, y: g.box.maxY }), t({ x: g.box.minX, y: g.box.maxY })];
      const ob = bbox([corners.map((q) => [q.x, q.y] as [number, number])]);
      if (b.knockout) for (const k of ['minX', 'minY', 'maxX', 'maxY'] as const) expect(Math.abs(kb[k] - ob[k]), k).toBeLessThan(0.01);
      // 文字：外框頂端與水平中心（角度 0、正面），寬度只是估計（筆畫字型的字寬表）
      // knockout 的文字是外框裡的洞，上面已經比過外框
      if (!b.knockout && ((b.angle === 0 && b.layer === 'F.SilkS' && g.text) || b.hide)) {
        const below = mine.filter((r) => r.every(([, y]) => y > p.y + b.h / 2 + 0.01));
        if (b.hide) return void expect(below.length).toBe(0);
        const tb = bbox(below);
        expect(Math.abs(tb.minY - (p.y + g.text!.box.minY))).toBeLessThan(0.005);
        expect(Math.abs((tb.minX + tb.maxX) / 2 - p.x)).toBeLessThan(0.005);
        expect(Math.abs(tb.maxX - tb.minX - (g.text!.box.maxX - g.text!.box.minX))).toBeLessThan(0.35);
        expect(Math.abs(tb.maxY - (p.y + g.text!.box.maxY))).toBeLessThan(0.05);
      }
    });
  });
});
