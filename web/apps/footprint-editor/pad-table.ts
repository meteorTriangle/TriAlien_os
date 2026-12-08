// Edit › Pad Table…（D14-10，14-D）：KiCad 10.0.8 錄製（rec-fpdlg.sh 的 padtable）——上方「Pad numbers: 1-2、
// Pad count: 3、Duplicate pads: none」，下面每個焊盤一列（依存檔順序：編號 StrNumCmp），欄位 Number、Type、Shape、
// X／Y Position、Size X／Y、Drill X／Y、Pad->Die Length、Pad->Die Delay。按 OK 一次寫回（一步復原）。
// 錄到的格子文字：NPTH／SMD／Through-hole、Circle／Rounded rectangle／Oval；其他選項的文字待 rec-fpptable.sh 截圖核對。
import type { EdaEditor, SList } from '@webos/eda-core';
import { KiDialog, TableGrid, hbox, kdLabel, spacer, type GridColumn } from '@webos/kicad-ui';
import { applyKind, applyShape, comparePads, readPad, strNumCmp, writePad, type PadProps, type PadShapeChoice, type PadTypeChoice } from '@webos/fp-editor';

const TYPES: readonly [PadTypeChoice, string][] = [
  ['thru_hole', 'Through-hole'],
  ['smd', 'SMD'],
  ['connect', 'Edge Connector'],
  ['np_thru_hole', 'NPTH'],
  ['aperture', 'SMD Aperture'],
];
const SHAPES: readonly [PadShapeChoice, string][] = [
  ['circle', 'Circle'],
  ['oval', 'Oval'],
  ['rect', 'Rectangle'],
  ['trapezoid', 'Trapezoid'],
  ['roundrect', 'Rounded rectangle'],
  ['chamfered', 'Chamfered rectangle'],
  ['chamfered_round', 'Chamfered with other corners rounded'],
  ['custom_circle', 'Custom (circular base)'],
  ['custom_rect', 'Custom (rectangular base)'],
];

const COLS: GridColumn[] = [
  { title: 'Number', width: '60px' },
  { title: 'Type', width: '96px', kind: 'choice', choices: TYPES.map(([, l]) => l) },
  { title: 'Shape', width: '168px', kind: 'choice', choices: SHAPES.map(([, l]) => l) },
  { title: 'X Position', width: '74px' },
  { title: 'Y Position', width: '74px' },
  { title: 'Size X', width: '60px' },
  { title: 'Size Y', width: '60px' },
  { title: 'Drill X', width: '60px' },
  { title: 'Drill Y', width: '60px' },
  { title: 'Pad->Die Length', width: '110px' },
  { title: 'Pad->Die Delay', width: '104px' },
];

const fmt = (v: number): string => `${Number(v.toFixed(6))} mm`;
const parse = (t: string, f: number): number => {
  const v = Number.parseFloat(t);
  return Number.isFinite(v) ? v : f;
};

/** 「1-2, 5, A1-A3」：同前綴的連續數字合成一段（依 StrNumCmp 排序）。 */
export function padNumberSummary(numbers: readonly string[]): string {
  const uniq = [...new Set(numbers.filter((n) => n !== ''))].sort(strNumCmp);
  const out: string[] = [];
  let i = 0;
  while (i < uniq.length) {
    const m = /^(.*?)(\d+)$/.exec(uniq[i]!);
    let j = i;
    if (m) {
      while (j + 1 < uniq.length) {
        const n = /^(.*?)(\d+)$/.exec(uniq[j + 1]!);
        if (!n || n[1] !== m[1] || Number(n[2]) !== Number(m[2]) + (j + 1 - i)) break;
        j++;
      }
    }
    out.push(j > i ? `${uniq[i]}-${uniq[j]}` : uniq[i]!);
    i = j + 1;
  }
  return out.length ? out.join(', ') : 'none';
}

function duplicates(numbers: readonly string[]): string {
  const seen = new Map<string, number>();
  for (const n of numbers) if (n !== '') seen.set(n, (seen.get(n) ?? 0) + 1);
  const d = [...seen].filter(([, c]) => c > 1).map(([n]) => n);
  return d.length ? d.sort(strNumCmp).join(', ') : 'none';
}

function row(p: PadProps): string[] {
  const hole = p.kind === 'thru_hole' || p.kind === 'np_thru_hole';
  return [
    p.number,
    TYPES.find(([k]) => k === p.kind)?.[1] ?? '',
    SHAPES.find(([k]) => k === p.shape)?.[1] ?? '',
    fmt(p.x),
    fmt(p.y),
    fmt(p.sizeX),
    fmt(p.sizeY),
    hole ? fmt(p.drillX) : '',
    hole ? fmt(p.drillY) : '',
    p.dieLength !== null ? fmt(p.dieLength) : '',
    p.dieDelay !== null ? `${Number(p.dieDelay.toFixed(6))} ps` : '',
  ];
}

export async function padTableDialog(editor: EdaEditor, padNodes: readonly SList[]): Promise<boolean> {
  const nodes = [...padNodes].sort(comparePads);
  const props = nodes.map(readPad);
  const numbers = props.map((p) => p.number);
  const d = new KiDialog({ title: 'Pad Table', ok: 'OK', cancel: 'Cancel', className: 'fp-pad-table' });
  const grid = new TableGrid(d, COLS, props.map(row), { buttons: [], fixedCell: (r, c) => c === 0 && (props[r]!.kind === 'np_thru_hole' || props[r]!.kind === 'aperture') });
  // KiCad：「Pad numbers」靠左，「Pad count」「Duplicate pads」在中間偏右
  const summary = hbox(kdLabel('Pad numbers:'), kdLabel(padNumberSummary(numbers)), spacer(), kdLabel('Pad count:'), kdLabel(String(nodes.length)), kdLabel('Duplicate pads:'), kdLabel(duplicates(numbers)), spacer());
  summary.classList.add('fp-pt-summary');
  d.body.append(
    summary,
    grid.el,
  );
  if (!(await d.show())) return false;
  const rows = grid.rows;
  const next = props.map((p0, i) => {
    const r = rows[i]!;
    let p: PadProps = { ...p0 };
    const kind = TYPES.find(([, l]) => l === r[1])?.[0] ?? p.kind;
    if (kind !== p.kind) p = applyKind(p, kind);
    const shape = SHAPES.find(([, l]) => l === r[2])?.[0] ?? p.shape;
    if (shape !== p.shape) p = applyShape(p, shape);
    p.number = r[0] ?? p.number;
    p.x = parse(r[3] ?? '', p.x);
    p.y = parse(r[4] ?? '', p.y);
    p.sizeX = parse(r[5] ?? '', p.sizeX);
    p.sizeY = p.shape === 'circle' || p.shape === 'custom_circle' ? p.sizeX : parse(r[6] ?? '', p.sizeY);
    p.drillX = parse(r[7] ?? '', p.drillX);
    p.drillY = p.holeOblong ? parse(r[8] ?? '', p.drillY) : p.drillX;
    p.dieLength = (r[9] ?? '').trim() === '' ? null : parse(r[9]!, 0);
    p.dieDelay = (r[10] ?? '').trim() === '' ? null : parse(r[10]!, 0);
    return p;
  });
  const changed = nodes.filter((_, i) => rows[i]!.join('\u0000') !== row(props[i]!).join('\u0000'));
  if (!changed.length) return false;
  editor.edit('Edit pads', changed, () => nodes.forEach((n, i) => changed.includes(n) && writePad(n, next[i]!)));
  return true;
}
