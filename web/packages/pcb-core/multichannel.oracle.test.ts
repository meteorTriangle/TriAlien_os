// 多通道（15-H3）和 KiCad 10.0.8 的比對：rec-pcb35／36 在 multichannel_mixer-unrouted 範例板（KICAD_CORPUS/demos/multichannel，
// 有語料才跑）上做 Generate Placement Rule Areas 與 Repeat Layout 後存出的檔。標準答案是 scripts/kicad-oracle/mcanswers.py
// 從存檔取出的摘要（fixtures/multichannel/kicad-answers.json.gz）：封裝的位置與參考編號／數值欄位、規則區外框、走線與過孔、
// 群組成員。這裡對同一塊板做同樣的運算，取同樣的摘要比對（座標容差 1e-6 mm）。
import { describe, expect, it } from 'vitest';
import { BoardDoc, type SList } from '@webos/eda-core';
import { corpusRoot, fs, path } from '@webos/eda-core/testing/env';
import { editCtx, normalizeLoaded, type EditCtx } from './board-edit';
import { generateRuleAreas, mcSheets, placementAreas, areaName, repeatLayout, REPEAT_DEFAULTS, type McOps, type RepeatOptions } from './multichannel';
import { setTrackNet, trackNetChanges } from './net-propagate';

const zlib = (globalThis as unknown as { process: { getBuiltinModule(n: string): unknown } }).process.getBuiltinModule('node:zlib') as {
  gunzipSync(b: Uint8Array): { toString(enc: 'utf8'): string };
};
const FIX = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'multichannel');

interface Summary {
  footprints: Record<string, { at: number[]; layer: string; fields: Record<string, (number | string | boolean)[] | null> }>;
  areas: Record<string, { pts: number[][]; placement: unknown[][] | null }>;
  tracks: (string | number)[][];
  groups: { name: string; members: string[] }[];
}
const answers = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(FIX, 'kicad-answers.json.gz'))).toString('utf8')) as Record<string, Summary>;

const corpus = corpusRoot();
const BOARD = 'demos/multichannel/multichannel_mixer-unrouted.kicad_pcb';

interface Board {
  root: SList;
  ctx: EditCtx;
}

/**
 * 錄製的起始板：`plain` 是範例板原樣（rec-pcb35 gen*）；`rep` 把 CH1 的 RV2 從 (142.5, 97.4) 移到 (143.5, 98.4)（rec-pcb35 rep）；
 * `nogrp` 再拿掉四個群組（rec-pcb36 的 pcb36-nogrp.kicad_pcb）。
 */
function load(kind: 'plain' | 'rep' | 'nogrp'): Board {
  let text = fs.readFileSync(path.join(corpus!, BOARD), 'utf8');
  if (kind !== 'plain') text = text.replace('(at 142.5 97.4 90)', '(at 143.5 98.4 90)');
  const doc = BoardDoc.parse(text);
  if (kind === 'nogrp') for (const g of doc.root.children('group')) doc.root.items.splice(doc.root.items.indexOf(g), 1);
  const ctx = editCtx(doc.root);
  normalizeLoaded(doc.root, ctx);
  return { root: doc.root, ctx };
}

const ops = (root: SList): McOps => ({
  insert: (n) => root.push(n),
  remove: (n) => {
    const i = root.items.indexOf(n);
    if (i >= 0) root.items.splice(i, 1);
  },
  edit: (_n, fn) => fn(),
});

const uuidOf = (n: SList): string => n.text('uuid') ?? n.text('tstamp') ?? '';
const refOf = (fp: SList): string => fp.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1) ?? '';
const nums = (n: SList | undefined): number[] => (n ? n.items.slice(1).filter((x): x is number => typeof x === 'number') : []);

function netOf(root: SList, n: SList): string {
  const c = n.child('net');
  if (!c) return '';
  const a = c.arg(0);
  if (typeof a === 'number') return c.argText(1) ?? root.children('net').find((x) => x.argNum(0) === a)?.argText(1) ?? '';
  return c.argText(0) ?? '';
}

/** mcanswers.py 的 summary 換成 TS。 */
function summary(root: SList): Summary {
  // KiCad 每次修改後依連接重算走線網路（15-H2）：存檔前做一次，等同 App 在每一步之後做
  for (const c of trackNetChanges(root)) setTrackNet(root, c.node, c.net);
  const desc = new Map<string, string>();
  const footprints: Summary['footprints'] = {};
  for (const fp of root.children('footprint')) {
    const r = refOf(fp);
    const f: Record<string, (number | string | boolean)[] | null> = {};
    for (const p of fp.children('property')) {
      const k = p.argText(0) ?? '';
      if (k !== 'Reference' && k !== 'Value') continue;
      const at = p.child('at');
      const hide = !!p.child('hide') && p.child('hide')!.argText(0) !== 'no';
      f[k] = at ? [...nums(at), p.text('layer') ?? '', hide] : null;
    }
    footprints[r] = { at: nums(fp.child('at')), layer: fp.text('layer') ?? '', fields: f };
    desc.set(uuidOf(fp), `fp:${r}`);
  }
  const areas: Summary['areas'] = {};
  for (const z of root.children('zone')) {
    const name = z.text('name') ?? '';
    if (name) {
      const pts = (z.child('polygon')?.child('pts')?.compactXY ?? []) as number[];
      const list: number[][] = [];
      if (pts.length) for (let i = 0; i < pts.length; i += 2) list.push([pts[i]!, pts[i + 1]!]);
      else for (const xy of z.child('polygon')?.child('pts')?.children('xy') ?? []) list.push(nums(xy));
      const pl = z.child('placement');
      areas[name] = { pts: list, placement: pl ? pl.lists().map((c) => [c.head, ...c.items.slice(1).map((a) => (typeof a === 'object' && a && 'text' in a ? (a as { text: string }).text : a))]) : null };
    }
    desc.set(uuidOf(z), `zone:${name}`);
  }
  const tracks: (string | number)[][] = [];
  for (const s of root.children('segment')) {
    const st = nums(s.child('start'));
    const en = nums(s.child('end'));
    const d = ['segment', s.text('layer') ?? '', netOf(root, s), s.child('width')?.argNum(0) ?? 0, st[0]!, st[1]!, en[0]!, en[1]!];
    tracks.push(d);
    desc.set(uuidOf(s), `segment:${d.slice(4).join(',')}`);
  }
  for (const v of root.children('via')) {
    const at = nums(v.child('at'));
    const d = ['via', netOf(root, v), v.child('size')?.argNum(0) ?? 0, v.child('drill')?.argNum(0) ?? 0, at[0]!, at[1]!];
    tracks.push(d);
    desc.set(uuidOf(v), `via:${d.slice(4).join(',')}`);
  }
  for (const g of root.children('group')) desc.set(uuidOf(g), 'group');
  const groups = root.children('group').map((g) => ({ name: g.argText(0) ?? '', members: (g.child('members')?.items.slice(1) ?? []).map((u) => desc.get(String(u)) ?? '?').sort() }));
  return { footprints, areas, tracks, groups };
}

const close = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const key = (d: (string | number)[]): string => d.map((x) => (typeof x === 'number' ? x.toFixed(6) : x)).join('|');
/** python 的 str(float)（143.5、80.54、-90.0 …）和 JS 的數字字串不同：成員描述裡的數字一律換成 6 位小數再比。 */
const memberKey = (m: string): string => m.replace(/-?\d+(\.\d+)?/g, (s) => Number(s).toFixed(6));

function compare(got: Summary, want: Summary, opts: { groups?: boolean } = {}): string[] {
  const bad: string[] = [];
  for (const [r, w] of Object.entries(want.footprints)) {
    const g = got.footprints[r];
    if (!g) {
      bad.push(`footprint ${r} missing`);
      continue;
    }
    const deg = (a: number[]): number[] => [a[0]!, a[1]!, (((a[2] ?? 0) % 360) + 360) % 360];
    const ga = deg(g.at);
    const wa = deg(w.at);
    if (!ga.every((v, i) => close(v, wa[i]!)) || g.layer !== w.layer) bad.push(`footprint ${r}: ${JSON.stringify([g.at, g.layer])} ≠ ${JSON.stringify([w.at, w.layer])}`);
    for (const k of ['Reference', 'Value']) {
      const gf = g.fields[k];
      const wf = w.fields[k];
      if (!wf || !gf) continue;
      // 角度取 0–360（KiCad 存檔時把舊格式欄位的 -90 寫成 270；比對的是擺放，不是存檔格式）
      const pad = (f: (number | string | boolean)[]): (number | string | boolean)[] => {
        const g = typeof f[2] === 'number' ? [...f] : [f[0]!, f[1]!, 0, ...f.slice(2)];
        g[2] = (((g[2] as number) % 360) + 360) % 360;
        return g;
      };
      const a = pad(gf);
      const b = pad(wf);
      if (a.length !== b.length || !a.every((v, i) => (typeof v === 'number' ? close(v, b[i] as number) : v === b[i]))) bad.push(`field ${r}.${k}: ${JSON.stringify(gf)} ≠ ${JSON.stringify(wf)}`);
    }
  }
  for (const [n, w] of Object.entries(want.areas)) {
    const g = got.areas[n];
    if (!g) {
      bad.push(`area ${n} missing`);
      continue;
    }
    if (g.pts.length !== w.pts.length || !g.pts.every((p, i) => close(p[0]!, w.pts[i]![0]!) && close(p[1]!, w.pts[i]![1]!))) bad.push(`area ${n}: ${JSON.stringify(g.pts)} ≠ ${JSON.stringify(w.pts)}`);
    if (JSON.stringify(g.placement) !== JSON.stringify(w.placement)) bad.push(`area ${n} placement: ${JSON.stringify(g.placement)} ≠ ${JSON.stringify(w.placement)}`);
  }
  if (Object.keys(got.areas).length !== Object.keys(want.areas).length) bad.push(`areas: ${Object.keys(got.areas)} ≠ ${Object.keys(want.areas)}`);
  const gt = got.tracks.map(key).sort();
  const wt = want.tracks.map(key).sort();
  const missing = wt.filter((x) => !gt.includes(x));
  const extra = gt.filter((x) => !wt.includes(x));
  if (missing.length || extra.length) bad.push(`tracks: missing ${missing.slice(0, 5).join(' ; ')} (${missing.length}), extra ${extra.slice(0, 5).join(' ; ')} (${extra.length})`);
  if (opts.groups !== false) {
    const gg = got.groups.map((g) => JSON.stringify([g.name, g.members.map(memberKey).sort()])).sort();
    const wg = want.groups.map((g) => JSON.stringify([g.name, g.members.map(memberKey).sort()])).sort();
    if (JSON.stringify(gg) !== JSON.stringify(wg)) bad.push(`groups: ${gg.length} vs ${wg.length}; ${gg.filter((x) => !wg.includes(x)).map((x) => x.slice(0, 200))}`);
  }
  return bad;
}

const sheet = (name: string) => ({ kind: 'sheet' as const, name });

function repeat(b: Board, opt: Partial<RepeatOptions>, targets?: string[]): void {
  const areas = placementAreas(b.root);
  const ref = areas.find((z) => areaName(z) === 'auto-placement-area-/CH1/')!;
  const ts = areas.filter((z) => z !== ref && (!targets || targets.includes(areaName(z)))).sort((x, y) => (areaName(x) < areaName(y) ? -1 : 1));
  repeatLayout(b.root, ref, ts, { ...REPEAT_DEFAULTS, ...opt }, b.ctx, ops(b.root));
}

describe.skipIf(!corpus)('多通道：KiCad 10.0.8 的存檔（rec-pcb35／36）', () => {
  it('Sheets 頁的列（gentabs-sheets）', () => {
    const b = load('plain');
    expect(mcSheets(b.root)).toEqual([
      { path: '/', file: 'multichannel_mixer.kicad_sch' },
      { path: '/CH1/', file: 'channel_strip.kicad_sch' },
      { path: '/CH2/', file: 'channel_strip.kicad_sch' },
      { path: '/CH3/', file: 'channel_strip.kicad_sch' },
      { path: '/CH4/', file: 'channel_strip.kicad_sch' },
    ]);
  });

  it('Generate：四個通道、取代既有規則區（genall）', () => {
    const b = load('plain');
    generateRuleAreas(b.root, ['/CH1/', '/CH2/', '/CH3/', '/CH4/'].map(sheet), { replace: true, group: false }, ops(b.root));
    expect(compare(summary(b.root), answers.genall!)).toEqual([]);
  });

  it('Generate：不取代時已有規則區的通道不動（gench1）', () => {
    const b = load('plain');
    expect(generateRuleAreas(b.root, [sheet('/CH1/')], { replace: false, group: false }, ops(b.root))).toEqual([]);
    expect(compare(summary(b.root), answers.gench1!)).toEqual([]);
  });

  it('Generate：取代並組成群組（gengrp）', () => {
    const b = load('plain');
    generateRuleAreas(b.root, [sheet('/CH1/')], { replace: true, group: true }, ops(b.root));
    expect(compare(summary(b.root), answers.gengrp!)).toEqual([]);
  });

  it('Repeat Layout：預設選項（rec-pcb36 repick）', () => {
    const b = load('nogrp');
    repeat(b, {});
    expect(compare(summary(b.root), answers.repick!)).toEqual([]);
  });

  it('Repeat Layout：目標區各自組成群組（repgrp）', () => {
    const b = load('nogrp');
    repeat(b, { groupItems: true });
    expect(compare(summary(b.root), answers.repgrp!)).toEqual([]);
  });

  it('Repeat Layout：錨點封裝 RV2（repanchor）', () => {
    const b = load('nogrp');
    repeat(b, { anchor: 'RV2' });
    expect(compare(summary(b.root), answers.repanchor!)).toEqual([]);
  });

  it('Repeat Layout：不複製走線（repnoroute）', () => {
    const b = load('nogrp');
    repeat(b, { copyRouting: false });
    expect(compare(summary(b.root), answers.repnoroute!)).toEqual([]);
  });

  it('Repeat Layout：只選 CH2（repsub）', () => {
    const b = load('nogrp');
    repeat(b, {}, ['auto-placement-area-/CH2/']);
    expect(compare(summary(b.root), answers.repsub!)).toEqual([]);
  });

  it('Repeat Layout：目標區在群組裡（rec-pcb35 rep，群組不比：D15-27 的刻意差異）', () => {
    const b = load('rep');
    repeat(b, {});
    expect(compare(summary(b.root), answers.rep!, { groups: false })).toEqual([]);
  });
});
