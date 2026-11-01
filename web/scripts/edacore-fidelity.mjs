// 往返保真度量測：node --import ./scripts/ts-loader.mjs scripts/edacore-fidelity.mjs [--big] [--show=N] [--ext=kicad_pcb]
// 對 .fixtures 內所有 KiCad 檔案做 serialize(parse(text)) === text，依檔案類型與格式版本統計 byte-for-byte 相同的比例，
// 並把不相同的案例以「第一個差異處的特徵」分類。
import fs from 'node:fs';
import path from 'node:path';
import { parse } from '../packages/eda-core/sexpr/parse.ts';
import { serialize } from '../packages/eda-core/sexpr/serialize.ts';

const root = new URL('../.fixtures/kicad/', import.meta.url).pathname;
const args = process.argv.slice(2);
const big = args.includes('--big');
const show = Number((args.find((a) => a.startsWith('--show=')) ?? '--show=0').slice(7));
const onlyExt = (args.find((a) => a.startsWith('--ext=')) ?? '').slice(6);
const exts = ['kicad_sym', 'kicad_mod', 'kicad_sch', 'kicad_pcb', 'sym-lib-table', 'fp-lib-table', 'net'];

function* walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

const stats = new Map();
let shown = 0;
for (const f of walk(root)) {
  const base = path.basename(f);
  const ext = exts.find((x) => base.endsWith('.' + x) || base === x);
  if (!ext || (onlyExt && ext !== onlyExt)) continue;
  const size = fs.statSync(f).size;
  if (!big && size > 20e6) continue;
  const t = fs.readFileSync(f, 'utf8');
  const ver = /\(version (\d+)\)/.exec(t.slice(0, 300))?.[1] ?? 'none';
  const key = `${ext} v${ver}`;
  let st = stats.get(key);
  if (!st) stats.set(key, (st = { n: 0, same: 0, bytes: 0, sameBytes: 0, sigs: new Map() }));
  st.n++;
  st.bytes += size;
  let s;
  try {
    s = serialize(parse(t));
  } catch (e) {
    s = 'ERR ' + e.message;
  }
  if (s === t) {
    st.same++;
    st.sameBytes += size;
    continue;
  }
  let i = 0;
  while (i < t.length && t[i] === s[i]) i++;
  const sig = JSON.stringify(t.slice(Math.max(0, i - 30), i + 25).replace(/-?\d+(\.\d+)?/g, 'N').replace(/"[^"]*"/g, '"S"'));
  st.sigs.set(sig, (st.sigs.get(sig) ?? 0) + 1);
  if (shown++ < show) {
    console.log(f, '\n  src:', JSON.stringify(t.slice(Math.max(0, i - 120), i + 100)), '\n  out:', JSON.stringify(s.slice(Math.max(0, i - 120), i + 100)));
  }
}
let tn = 0;
let ts = 0;
for (const [k, st] of [...stats].sort()) {
  tn += st.n;
  ts += st.same;
  console.log(`${k.padEnd(24)} ${String(st.same).padStart(6)}/${String(st.n).padEnd(6)} ${((100 * st.same) / st.n).toFixed(2)}%`);
  for (const [sig, c] of [...st.sigs].sort((a, b) => b[1] - a[1]).slice(0, 3)) console.log(`      ${c}× ${sig}`);
}
console.log(`TOTAL ${ts}/${tn} ${((100 * ts) / tn).toFixed(2)}%`);
