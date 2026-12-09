#!/usr/bin/env node
// 淚滴的標準答案（15-G2）：從 KiCad 10.0.8 存出的板（rec-pcb22／23／24 錄製的結果）取出每個淚滴覆銅區的
// 類型、網路、層與頂點，寫成 pcb-core/fixtures/teardrop/kicad-teardrops.json.gz（teardrop.oracle.test.ts 用）。
//
// 用法：node scripts/kicad-oracle/tdanswers.cjs out.json.gz key=board.kicad_pcb …
// 另外 key 以 blocks: 開頭（blocks:lab2/def=board.kicad_pcb）時取出焊盤／過孔的 (teardrops …) 區塊：
// [uuid, 區塊文字（單行）, 下一個兄弟節點的名稱]，用來檢查 Set Teardrops 寫入的參數與位置。
const fs = require('fs');
const zlib = require('zlib');

function parse(text) {
  let i = 0;
  const n = text.length;
  const read = () => {
    while (i < n) {
      const c = text[i];
      if (c === ' ' || c === '\n' || c === '\t' || c === '\r') {
        i++;
        continue;
      }
      if (c === '(') {
        i++;
        const out = [];
        for (;;) {
          while (i < n && /\s/.test(text[i])) i++;
          if (text[i] === ')') {
            i++;
            return out;
          }
          out.push(read());
        }
      }
      if (c === '"') {
        i++;
        let s = '';
        while (text[i] !== '"') {
          if (text[i] === '\\') i++;
          s += text[i++];
        }
        i++;
        return { s };
      }
      let s = '';
      while (i < n && !/[\s()]/.test(text[i])) s += text[i++];
      return s;
    }
  };
  return read();
}
const head = (l) => (Array.isArray(l) ? l[0] : null);
const kid = (l, h) => l.find((x) => head(x) === h);
const str = (x) => (x && typeof x === 'object' && 's' in x ? x.s : x);

const flat = (x) => (Array.isArray(x) ? '(' + x.map(flat).join(' ') + ')' : typeof x === 'object' ? JSON.stringify(x.s) : x);
function blocks(root) {
  const out = [];
  const visit = (n) => {
    const i = n.findIndex((x) => head(x) === 'teardrops');
    if (i >= 0) out.push([str(kid(n, 'uuid')[1]), flat(n[i]), head(n[i + 1])]);
  };
  for (const x of root) {
    if (head(x) === 'via') visit(x);
    if (head(x) === 'footprint') for (const p of x.filter((y) => head(y) === 'pad')) visit(p);
  }
  return out;
}

const [out, ...pairs] = process.argv.slice(2);
const answers = {};
for (const p of pairs) {
  const [key, file] = p.split('=');
  const root = parse(fs.readFileSync(file, 'utf8'));
  if (key.startsWith('blocks:')) {
    answers[key] = blocks(root);
    console.log(key, answers[key].length);
    continue;
  }
  const zones = [];
  for (const z of root.filter((x) => head(x) === 'zone')) {
    const td = kid(kid(z, 'attr') ?? [], 'teardrop');
    if (!td) continue;
    const pts = kid(kid(z, 'polygon'), 'pts').slice(1).flatMap((q) => [Number(q[1]), Number(q[2])]);
    zones.push([str(kid(td, 'type')[1]), str(kid(z, 'net')[1]), str(kid(z, 'layer')[1]), Number(kid(z, 'priority')[1]), pts]);
  }
  answers[key] = zones;
  console.log(key, zones.length);
}
fs.writeFileSync(out, zlib.gzipSync(JSON.stringify(answers), { level: 9 }));
