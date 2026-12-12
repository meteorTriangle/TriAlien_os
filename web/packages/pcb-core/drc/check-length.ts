// 長度與偏移（16-M）：自訂規則的 length／skew 約束。比的是 Net Inspector 的 Total Length（mm）；約束值帶時間單位
// （ps／fs）時改比延遲（ps，調校設定檔的時域計算）。訊息格式與 kicad-cli 10.0.8 相同：
//   Track length out of range (rule 'd_L1' max length 1.000e-03 ps; actual 140.00 ps)
//   Skew between tracks out of range (rule 'sk_M' max skew 0.5000 mm; actual -1.0000 mm; target net length 20.2278 mm (from M_P); actual 19.2278 mm)
import type { SList } from '@webos/eda-core';
import { inspectBoardNets, type NetInspectorRow } from '../net-inspector';
import type { DruConstraint, DruRule } from './dru';
import { mmText } from './rules';
import type { DrcCheck, DrcContext } from './run';

/** 延遲的文字：2 位小數加「 ps」；不是 0 卻小到 2 位小數會變 0 時用 3 位有效小數的指數（`1.000e-03 ps`）。 */
export function psText(v: number): string {
  if (v !== 0 && Math.abs(v) < 0.005) {
    const [m, e] = v.toExponential(3).split('e');
    const sign = e!.startsWith('-') ? '-' : '+';
    return `${m}e${sign}${e!.replace(/^[-+]/, '').padStart(2, '0')} ps`;
  }
  return `${v.toFixed(2)} ps`;
}

interface Group {
  rule: DruRule;
  c: DruConstraint;
  /** 網路（檔案內名稱）依第一次出現的順序。 */
  nets: string[];
}

/** 每種約束：規則 → 適用的網路。條件以走線與過孔求值（只有焊盤、沒有走線的網路不檢查）。 */
function groups(ctx: DrcContext, type: 'length' | 'skew'): Group[] {
  if (!ctx.engine.rules.some((r) => r.constraints.some((k) => k.type === type))) return [];
  const out = new Map<DruRule, Group>();
  const seen = new Map<DruRule, Set<string>>();
  const items: { node: SList; net?: string; layer?: string; seq: number }[] = [
    ...ctx.board.shape.tracks.map((t) => ({ node: t.node, net: t.net, layer: t.layer, seq: t.seq })),
    ...ctx.board.shape.vias.map((v) => ({ node: v.node, net: v.net, seq: v.seq })),
  ].sort((a, b) => a.seq - b.seq);
  for (const it of items) {
    if (!it.net) continue;
    const hit = ctx.engine.constraintFor(type, it.node, it.layer);
    if (!hit) continue;
    let g = out.get(hit.rule);
    if (!g) {
      out.set(hit.rule, (g = { rule: hit.rule, c: hit.constraint, nets: [] }));
      seen.set(hit.rule, new Set());
    }
    const s = seen.get(hit.rule)!;
    if (!s.has(it.net)) {
      s.add(it.net);
      g.nets.push(it.net);
    }
  }
  return [...out.values()].sort((a, b) => a.rule.index - b.rule.index);
}

function rowsOf(ctx: DrcContext): Map<string, NetInspectorRow> {
  return ctx.memo('netInspectorRows', () => new Map(inspectBoardNets(ctx.board.root, ctx.project, ctx.board.shape).rows.map((r) => [r.raw, r] as const)));
}

const EPS = 1e-9;

const lengthCheck: DrcCheck = (ctx) => {
  if (!ctx.enabled('length_out_of_range')) return;
  const gs = groups(ctx, 'length');
  if (gs.length === 0) return;
  const rows = rowsOf(ctx);
  const pads = new Map<string, SList[]>();
  for (const f of ctx.board.footprints)
    for (const p of f.placed.pads) {
      if (!p.net) continue;
      const a = pads.get(p.net);
      if (a) a.push(p.pad.node);
      else pads.set(p.net, [p.pad.node]);
    }
  for (const g of gs) {
    const fmt = g.c.time ? psText : mmText;
    for (const net of g.nets) {
      const r = rows.get(net);
      const v = g.c.time ? (r?.delay?.total ?? 0) : (r?.totalLength ?? 0);
      let detail: string | undefined;
      if (g.c.min !== undefined && v < g.c.min - EPS) detail = `rule '${g.rule.name}' min length ${fmt(g.c.min)}; actual ${fmt(v)}`;
      else if (g.c.max !== undefined && v > g.c.max + EPS) detail = `rule '${g.rule.name}' max length ${fmt(g.c.max)}; actual ${fmt(v)}`;
      if (!detail) continue;
      // 項目：網路的頭尾兩個焊盤（檔案順序；KiCad 偶爾報成焊盤＋第一段走線，規則不明，DECISIONS D16-13）
      const ps = pads.get(net) ?? [];
      const tracks = ctx.board.shape.tracks.filter((t) => t.net === net).map((t) => t.node);
      const its = ps.length >= 2 ? [ps[0]!, ps[ps.length - 1]!] : [...ps, ...tracks].slice(0, 2);
      ctx.report('length_out_of_range', its, { detail, rule: g.rule.name });
    }
  }
};

const skewCheck: DrcCheck = (ctx) => {
  if (!ctx.enabled('skew_out_of_range')) return;
  const gs = groups(ctx, 'skew');
  if (gs.length === 0) return;
  const rows = rowsOf(ctx);
  for (const g of gs) {
    const fmt = g.c.time ? psText : mmText;
    const val = (net: string): number => {
      const r = rows.get(net);
      return g.c.time ? (r?.delay?.total ?? 0) : (r?.totalLength ?? 0);
    };
    let target = '';
    let tv = -Infinity;
    for (const n of g.nets) if (val(n) > tv) [target, tv] = [n, val(n)];
    const tName = rows.get(target)?.name ?? target;
    for (const net of g.nets) {
      const v = val(net);
      const skew = v - tv;
      let detail: string | undefined;
      if (g.c.max !== undefined && Math.abs(skew) > g.c.max + EPS) detail = `max skew ${fmt(g.c.max)}`;
      else if (g.c.min !== undefined && Math.abs(skew) < g.c.min - EPS) detail = `min skew ${fmt(g.c.min)}`;
      if (!detail) continue;
      // 項目：這個網路檔案順序最後一段走線
      const last = ctx.board.shape.tracks.filter((t) => t.net === net).pop();
      if (!last) continue;
      ctx.report('skew_out_of_range', [last.node], {
        detail: `rule '${g.rule.name}' ${detail}; actual ${fmt(skew)}; target net length ${fmt(tv)} (from ${tName}); actual ${fmt(v)}`,
        rule: g.rule.name,
      });
    }
  }
};

export const lengthChecks: DrcCheck[] = [lengthCheck, skewCheck];
