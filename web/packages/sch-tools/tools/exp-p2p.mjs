// 實驗：用不同的腳位排序重現 kicad-cli 的 pin_to_pin（以 net + 描述的多重集合比對）
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from './ercdiff-lib.mjs';
import { buildGraph, PIN_TYPES, DEFAULT_PIN_MAP, PIN_TYPE_LABEL } from '../index.ts';

const [dir, rootFile] = process.argv.slice(2);
const { design } = loadProject(dir, rootFile);
const g = buildGraph(design);
const oracle = JSON.parse(fs.readFileSync(path.join(dir, 'erc-oracle.json'), 'utf8'));
const byUuid = new Map(g.items.filter((i) => i.pin).map((i) => [i.uuid, i]));
const oPairs = new Map();
for (const v of oracle.sheets.flatMap((s) => s.violations)) {
  if (v.type !== 'pin_to_pin') continue;
  const it = byUuid.get(v.items[0].uuid);
  const k = g.subs[it.sub].net + '|' + v.description;
  oPairs.set(k, (oPairs.get(k) ?? 0) + 1);
}
const idx = (t) => PIN_TYPES.indexOf(t);
const rankA = (t) => (t === 'unspecified' ? 100 : idx(t));
const strategies = {
  'file/near': (pins) => pins.map((p, i) => ({ p, i })).sort((a, b) => rankA(a.p.pin.type) - rankA(b.p.pin.type) || a.i - b.i).map((x) => x.p),
  'x,y': (pins) => [...pins].sort((a, b) => rankA(a.pin.type) - rankA(b.pin.type) || a.at.x - b.at.x || a.at.y - b.at.y),
  'y,x': (pins) => [...pins].sort((a, b) => rankA(a.pin.type) - rankA(b.pin.type) || a.at.y - b.at.y || a.at.x - b.at.x),
  'uuid': (pins) => [...pins].sort((a, b) => rankA(a.pin.type) - rankA(b.pin.type) || (a.uuid < b.uuid ? -1 : 1)),
  'rev': (pins) => pins.map((p, i) => ({ p, i })).sort((a, b) => rankA(a.p.pin.type) - rankA(b.p.pin.type) || b.i - a.i).map((x) => x.p),
  'ref': (pins) => [...pins].sort((a, b) => rankA(a.pin.type) - rankA(b.pin.type) || (a.pin.ref < b.pin.ref ? -1 : a.pin.ref > b.pin.ref ? 1 : 0)),
};
for (const [name, order] of Object.entries(strategies)) {
  for (const dirn of ['down', 'up']) {
    const mine = new Map();
    for (const net of g.nets) {
      if (net.bus || net.pins.length < 2) continue;
      const pins = order(net.pins);
      for (let i = 1; i < pins.length; i++) {
        const ref = pins[i];
        const js = dirn === 'down' ? [...Array(i).keys()].reverse() : [...Array(i).keys()];
        for (const j of js) {
          const test = pins[j];
          const lvl = DEFAULT_PIN_MAP[idx(ref.pin.type)][idx(test.pin.type)];
          if (lvl === 0) continue;
          const sev = lvl === 2 ? 'x' : '';
          const k = net.id + `|Pins of type ${PIN_TYPE_LABEL[ref.pin.type]} and ${PIN_TYPE_LABEL[test.pin.type]} are connected`;
          mine.set(k, (mine.get(k) ?? 0) + 1);
          break;
        }
      }
    }
    let match = 0;
    for (const [k, n] of oPairs) match += Math.min(n, mine.get(k) ?? 0);
    console.log(name, dirn, 'matched', match, '/', [...oPairs.values()].reduce((a, b) => a + b, 0));
  }
}

// 模型 S：優先在同一個 subgraph 內找衝突腳位，找不到才在整個 net 找
const conflict = (a, b) => DEFAULT_PIN_MAP[idx(a.pin.type)][idx(b.pin.type)] !== 0;
const variants = {
  'sub:file-order-first / net:power_in-first': (ref, net, order) => {
    const same = order.filter((p) => p !== ref && p.sub === ref.sub && conflict(ref, p));
    if (same.length) return same[0];
    return order.find((p) => p !== ref && conflict(ref, p));
  },
  'sub:nearest-earlier / net:first': (ref, net, order) => {
    const k = order.indexOf(ref);
    const same = order.slice(0, k).reverse().filter((p) => p.sub === ref.sub && conflict(ref, p));
    if (same.length) return same[0];
    return order.slice(0, k).find((p) => conflict(ref, p));
  },
  'sub:earlier-first / net:nearest': (ref, net, order) => {
    const k = order.indexOf(ref);
    const same = order.slice(0, k).filter((p) => p.sub === ref.sub && conflict(ref, p));
    if (same.length) return same[0];
    return order.slice(0, k).reverse().find((p) => conflict(ref, p));
  },
};
for (const [vn, fn] of Object.entries(variants)) {
  for (const oname of ['unspec-last', 'power-first']) {
    const rank = oname === 'unspec-last' ? rankA : (t) => ({ power_in: -1, unspecified: 100 }[t] ?? idx(t));
    const mine = new Map();
    for (const net of g.nets) {
      if (net.bus || net.pins.length < 2) continue;
      const order = net.pins.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p.pin.type) - rank(b.p.pin.type) || a.i - b.i).map((x) => x.p);
      for (let i = 1; i < order.length; i++) {
        const ref = order[i];
        // 只有排在後面有衝突的腳位才當 ref：用「前面存在衝突腳位」判斷
        if (!order.slice(0, i).some((p) => conflict(ref, p))) continue;
        const partner = fn(ref, net, order);
        if (!partner) continue;
        const k = net.id + `|Pins of type ${PIN_TYPE_LABEL[ref.pin.type]} and ${PIN_TYPE_LABEL[partner.pin.type]} are connected`;
        mine.set(k, (mine.get(k) ?? 0) + 1);
      }
    }
    let m = 0;
    for (const [k, n] of oPairs) m += Math.min(n, mine.get(k) ?? 0);
    console.log(vn, oname, m, '/', [...oPairs.values()].reduce((a, b) => a + b, 0), 'mine total', [...mine.values()].reduce((a, b) => a + b, 0));
  }
}
