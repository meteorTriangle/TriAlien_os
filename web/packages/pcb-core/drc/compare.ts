// 與 kicad-cli 的 DRC 輸出比對（15-F）：以「類型＋項目 uuid 集合」配對，同一組項目有多筆時（例如每層一筆的
// connection_width）優先配描述相同的。
import type { KicadDrcJson, KicadDrcViolation } from './types';

/** kicad-cli 每種類型最多報 199 筆（demo 板上 silk_overlap、drill_out_of_range 等都停在 199）。 */
export const KICAD_TYPE_CAP = 199;

export interface DrcTypeStat {
  type: string;
  oracle: number;
  ours: number;
  matched: number;
}

export interface DrcDiff {
  perType: DrcTypeStat[];
  onlyOracle: KicadDrcViolation[];
  onlyOurs: KicadDrcViolation[];
  /** 配對成功但嚴重度、描述、項目描述或位置不同。 */
  fieldMismatch: { type: string; what: string }[];
}

export interface DrcCompareOptions {
  /** 不比對的類型。 */
  ignoreTypes?: ReadonlySet<string>;
  /** 位置容差（mm），預設 2e-6。 */
  posTol?: number;
}

const sig = (v: KicadDrcViolation): string => `${v.type}|${v.items.map((i) => i.uuid).sort().join(',')}`;

export function compareDrc(oracle: KicadDrcJson, mine: KicadDrcJson, opts: DrcCompareOptions = {}): DrcDiff {
  const ignore = opts.ignoreTypes ?? new Set<string>();
  const tol = opts.posTol ?? 2e-6;
  const flat = (j: KicadDrcJson): KicadDrcViolation[] => [...j.violations, ...j.unconnected_items].filter((v) => !ignore.has(v.type));
  const o = flat(oracle);
  const m = flat(mine);
  const om = new Map<string, KicadDrcViolation[]>();
  for (const v of o) {
    const k = sig(v);
    const a = om.get(k);
    if (a) a.push(v);
    else om.set(k, [v]);
  }
  const types = new Map<string, DrcTypeStat>();
  const stat = (t: string): DrcTypeStat => {
    let s = types.get(t);
    if (!s) types.set(t, (s = { type: t, oracle: 0, ours: 0, matched: 0 }));
    return s;
  };
  for (const v of o) stat(v.type).oracle++;
  const onlyOurs: KicadDrcViolation[] = [];
  const fieldMismatch: DrcDiff['fieldMismatch'] = [];
  for (const x of m) {
    stat(x.type).ours++;
    const cand = om.get(sig(x));
    if (!cand || cand.length === 0) {
      onlyOurs.push(x);
      continue;
    }
    let i = cand.findIndex((y) => y.description === x.description);
    if (i < 0) i = 0;
    const y = cand.splice(i, 1)[0]!;
    stat(x.type).matched++;
    const what: string[] = [];
    if (y.severity !== x.severity) what.push(`severity ${y.severity} vs ${x.severity}`);
    if (y.description !== x.description) what.push(`description "${y.description}" vs "${x.description}"`);
    if (!!y.excluded !== !!x.excluded) what.push(`excluded ${!!y.excluded} vs ${!!x.excluded}`);
    if (y.rule !== undefined && x.rule !== undefined && y.rule !== x.rule) what.push(`rule "${y.rule}" vs "${x.rule}"`);
    for (const yi of y.items) {
      const xi = x.items.find((q) => q.uuid === yi.uuid);
      if (!xi) continue;
      if (xi.description !== yi.description) what.push(`item "${yi.description}" vs "${xi.description}"`);
      if (Math.abs(xi.pos.x - yi.pos.x) > tol || Math.abs(xi.pos.y - yi.pos.y) > tol) what.push(`pos ${yi.description}: ${yi.pos.x},${yi.pos.y} vs ${xi.pos.x},${xi.pos.y}`);
    }
    if (y.items.map((i) => i.uuid).join() !== x.items.map((i) => i.uuid).join() && y.items.length === x.items.length) what.push('item order');
    for (const w of what) fieldMismatch.push({ type: x.type, what: w });
  }
  return { perType: [...types.values()].sort((a, b) => a.type.localeCompare(b.type)), onlyOracle: [...om.values()].flat(), onlyOurs, fieldMismatch };
}
