// 對整個語料做往返統計：node --experimental-transform-types --import ./register.mjs corpus-stats.mjs [根目錄]
import fs from 'node:fs';
import path from 'node:path';
import { parse } from '../sexpr/parse.ts';
import { serialize } from '../sexpr/serialize.ts';
import { Blob, SList, Sym } from '../sexpr/types.ts';

const root = process.argv[2] ?? process.env.HOME + '/kicad-corpus';
const maxSize = Number(process.env.MAXSIZE ?? 1e9);
const kinds = { '.kicad_sym': 'sym', '.kicad_mod': 'mod', '.kicad_sch': 'sch', '.kicad_pcb': 'pcb' };
function* walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) yield* walk(p); else yield p; } }
// token 樹比對（迭代）
function same(a, b) {
  const st = [[a, b]];
  while (st.length) {
    const [x, y] = st.pop();
    if (x instanceof SList) {
      if (!(y instanceof SList)) return false;
      const xi = x.items, yi = y.items;
      if (xi.length !== yi.length) return false;
      for (let i = 0; i < xi.length; i++) st.push([xi[i], yi[i]]);
    } else if (x instanceof Sym) { if (!(y instanceof Sym) || x.text !== y.text) return false; }
    else if (x instanceof Blob) { if (!(y instanceof Blob) || x.data !== y.data) return false; }
    else if (!Object.is(x, y)) return false;
  }
  return true;
}
const stats = {};
const failures = [];
for (const f of walk(root)) {
  const ext = Object.keys(kinds).find((e) => f.endsWith(e));
  if (!ext) continue;
  const size = fs.statSync(f).size;
  if (size > maxSize) continue;
  const k = kinds[ext];
  const s = (stats[k] ??= { files: 0, bytes: 0, identical: 0, tokenEqual: 0, parseErr: 0, parseMs: 0, serMs: 0 });
  const text = fs.readFileSync(f, 'utf8');
  s.files++; s.bytes += size;
  let root1;
  const t0 = performance.now();
  try { root1 = parse(text); } catch (e) { s.parseErr++; failures.push(['PARSE', f, e.message]); continue; }
  const t1 = performance.now();
  const out = serialize(root1);
  const t2 = performance.now();
  s.parseMs += t1 - t0; s.serMs += t2 - t1;
  if (out === text) { s.identical++; s.tokenEqual++; continue; }
  let ok = false;
  try { ok = same(root1, parse(out)); } catch (e) { ok = false; }
  if (ok) s.tokenEqual++; else failures.push(['TOKEN', f]);
}
for (const [k, s] of Object.entries(stats)) {
  console.log(`${k}: files=${s.files} (${(s.bytes / 1e6).toFixed(1)} MB) byteIdentical=${s.identical} (${((100 * s.identical) / (s.files - s.parseErr)).toFixed(2)}%) tokenEqual=${s.tokenEqual} (${((100 * s.tokenEqual) / (s.files - s.parseErr)).toFixed(2)}%) parseErrors=${s.parseErr} parse=${s.parseMs.toFixed(0)}ms serialize=${s.serMs.toFixed(0)}ms`);
}
for (const f of failures.slice(0, 20)) console.log(f.join(' | '));
