import { expandBusMembers, type Vec2 } from '@webos/eda-core';
import type { ErcEnv } from './erc-core';
import type { GItem, GNet, SubGraph } from './graph';
import { ercItem } from './erc-types';

const key = (p: Vec2): string => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;
const isLabel = (k: string): boolean => k === 'label' || k === 'global' || k === 'hier';

/** 某個圖紙上，每個座標有哪些物件的連接點落在那裡。 */
function pointIndex(items: GItem[]): Map<string, GItem[]> {
  const m = new Map<string, GItem[]>();
  const add = (p: Vec2, it: GItem): void => {
    const k = key(p);
    let a = m.get(k);
    if (!a) m.set(k, (a = []));
    a.push(it);
  };
  for (const it of items) {
    add(it.at, it);
    if ((it.kind === 'wire' || it.kind === 'bus') && it.end) add(it.end, it);
  }
  return m;
}

const onGrid = (v: number, grid: number): boolean => {
  const r = Math.abs(v / grid - Math.round(v / grid));
  return r * grid < 1e-4;
};

/**
 * 標籤、導線、bus、junction、網路名稱相關的檢查。
 * 導線端點／離格／標籤未連接這幾項，kicad-cli 都記在根圖紙（即使物件在子圖紙），這裡照做。
 */
export function checkLabelsAndWires(env: ErcEnv): void {
  const { graph, c } = env;
  undefinedNetclasses(env);
  const grid = env.ctx.connectionGrid ?? 1.27;
  const root = graph.design.sheets[0]!;

  for (const inst of graph.design.sheets) {
    const items = graph.bySheet.get(inst.index) ?? [];
    const pts = pointIndex(items);
    const wires = items.filter((i) => i.kind === 'wire' || i.kind === 'bus');

    // 導線端點沒接到任何東西：每個端點各報一次，位置取導線起點（與 kicad-cli 相同）；bus 不檢查
    for (const w of wires) {
      if (w.kind === 'bus') continue;
      for (const e of [w.at, w.end!]) {
        const others = (pts.get(key(e)) ?? []).filter((o) => o !== w && (o.kind !== 'wire' && o.kind !== 'bus' ? true : o.kind === w.kind));
        if (others.length === 0) c.add('unconnected_wire_endpoint', 'Unconnected wire endpoint', [ercItem(w)], root);
      }
    }

    // 離格：每個導線、每個符號各報一次（第一個離格的端點／腳位），位置取物件本身的位置
    for (const w of wires) {
      if (!onGrid(w.at.x, grid) || !onGrid(w.at.y, grid) || !onGrid(w.end!.x, grid) || !onGrid(w.end!.y, grid)) {
        c.add('endpoint_off_grid', 'Symbol pin or wire end off connection grid', [ercItem(w)], root);
      }
    }
    const symbolsDone = new Set<unknown>();
    for (const it of items) {
      if (it.kind !== 'pin' || symbolsDone.has(it.node)) continue;
      if (onGrid(it.at.x, grid) && onGrid(it.at.y, grid)) continue;
      symbolsDone.add(it.node);
      c.add('endpoint_off_grid', 'Symbol pin or wire end off connection grid', [ercItem(it)], root);
    }

    fourWay(env, items, wires);
    busEntries(env, items);
  }

  for (const sub of graph.subs) {
    if (sub.virtual) continue;
    wireDangling(env, sub);
    multipleNames(env, sub);
    busChecks(env, sub);
  }
  for (const net of graph.nets) labelNet(env, net);
  localGlobal(env);
  similarLabels(env);
  singleGlobal(env);
}

/** 沒有任何元件腳位的 net 上的標籤是「未連接」；只有一支腳位的 net 上的標籤是「孤立腳位標籤」。 */
function labelNet(env: ErcEnv, net: GNet): void {
  if (net.labels.length === 0) return;
  const root = env.graph.design.sheets[0]!;
  // 有 bus 語法的標籤（`D[0..3]`、`{A B}`、別名）是 bus 標籤，不算「未連接」；bus 上的一般標籤則是
  const labels = net.labels.filter((l) => !expandBusMembers(l.text ?? '', env.graph.aliases));
  if (net.bus && net.pins.length === 0) for (const l of labels) env.c.add('label_dangling', 'Label not connected', [ercItem(l)], root);
  if (net.bus) return;
  if (net.pins.length === 0) for (const l of labels) env.c.add('label_dangling', 'Label not connected', [ercItem(l)], root);
  else if (net.pins.length === 1 && !net.subs.some((si) => env.graph.subs[si]!.items.some((i) => i.kind === 'noconnect'))) for (const l of net.labels) env.c.add('isolated_pin_label', 'Label connected to only one pin', [ercItem(l)], l.sheet);
}

function wireDangling(env: ErcEnv, sub: SubGraph): void {
  if (sub.bus) return;
  const wires = sub.items.filter((i) => i.kind === 'wire');
  if (wires.length === 0 || sub.items.some((i) => i.kind !== 'wire' && i.kind !== 'junction' && i.kind !== 'noconnect')) return;
  env.c.add('wire_dangling', 'Wires not connected to anything', wires.slice(0, 2).map((w) => ercItem(w)), env.graph.design.sheets[0]!);
}

/** 同一點有 4 個以上連接點（導線端點與腳位；同一個符號疊在同一點的腳位只算一個）。記在根圖紙（kicad-cli 的行為）。 */
function fourWay(env: ErcEnv, items: GItem[], wires: GItem[]): void {
  const at = new Map<string, { wires: GItem[]; pins: Set<unknown> }>();
  const slot = (p: Vec2): { wires: GItem[]; pins: Set<unknown> } => {
    const k = key(p);
    let a = at.get(k);
    if (!a) at.set(k, (a = { wires: [], pins: new Set() }));
    return a;
  };
  for (const w of wires) if (w.kind === 'wire') for (const e of [w.at, w.end!]) slot(e).wires.push(w);
  for (const it of items) if (it.kind === 'pin') slot(it.at).pins.add(it.node);
  for (const [k, e] of at) {
    if (e.wires.length + e.pins.size < 4 || e.wires.length < 2) continue;
    const [x, y] = k.split(',').map(Number) as [number, number];
    const first = e.wires[0]!;
    const other = e.wires.find((w) => (w.at.x === w.end!.x) !== (first.at.x === first.end!.x)) ?? e.wires[1]!;
    env.c.add('four_way_junction', `Four items connected at ${x}, ${y}`, [ercItem(first), ercItem(other)], env.graph.design.sheets[0]!);
  }
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** 同一組相連物件上有兩個以上不同的網路名稱。 */
function multipleNames(env: ErcEnv, sub: SubGraph): void {
  if (sub.bus) return;
  const drivers = sub.drivers.filter((d) => d.item && d.item.kind !== 'sheetpin');
  if (drivers.length < 2) return;
  const sorted = [...drivers].sort((a, b) => b.priority - a.priority || a.depth - b.depth || cmp(a.name, b.name));
  const primary = sorted[0]!;
  // 還有多個不同名稱時 kicad-cli 報的是排序後最後一個（由 kit-dev 的三個電源名稱歸納）
  const secondary = [...sorted].reverse().find((d) => d.name !== primary.name);
  if (!secondary) return;
  const items = [ercItem(primary.item!), ercItem(secondary.item!)];
  if (secondary.text === primary.text) env.c.add('same_local_global_label', 'Local and global labels have same name', items, primary.item!.sheet);
  else env.c.add('multiple_net_names', `Both ${primary.text} and ${secondary.text} are attached to the same items; ${primary.text} will be used in the netlist`, items, primary.item!.sheet);
}

/** 同一張圖紙上，區域標籤與同名的全域標籤／電源符號放在不同位置（接在一起）。 */
function localGlobal(env: ErcEnv): void {
  const { graph, c } = env;
  const done = new Set<string>();
  for (const inst of graph.design.sheets) {
    const items = graph.bySheet.get(inst.index) ?? [];
    const globals = new Map<string, GItem>();
    for (const it of items) {
      if (it.kind === 'global' && !globals.has(it.text ?? '')) globals.set(it.text ?? '', it);
      if (it.kind === 'pin' && it.pin!.implicitNet !== undefined && !it.pin!.implicitLocal && !globals.has(it.pin!.implicitNet)) globals.set(it.pin!.implicitNet, it);
    }
    for (const l of items) {
      if (l.kind !== 'label') continue;
      const g = globals.get(l.text ?? '');
      // 同一張圖紙、同一個名稱只報一次
      if (!g || g.sub === l.sub || done.has(`${inst.index}|${l.text}`)) continue;
      done.add(`${inst.index}|${l.text}`);
      c.add('same_local_global_label', 'Local and global labels have same name', [ercItem(g), ercItem(l)], inst);
    }
  }
}

function similarLabels(env: ErcEnv): void {
  const { graph, c } = env;
  const labels = graph.items.filter((i) => isLabel(i.kind) && (i.text ?? '') !== '');
  const byLower = new Map<string, GItem[]>();
  for (const l of labels) {
    const k = (l.text ?? '').toLowerCase();
    let a = byLower.get(k);
    if (!a) byLower.set(k, (a = []));
    a.push(l);
  }
  const rank = (i: GItem): number => (i.kind === 'global' ? 0 : i.kind === 'label' ? 1 : 2);
  for (const group of byLower.values()) {
    if (new Set(group.map((g) => g.text)).size < 2) continue;
    const g = [...group].sort((a, b) => rank(a) - rank(b));
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        if (g[i]!.text === g[j]!.text) continue;
        c.add('similar_labels', 'Labels are similar (lower/upper case difference only)', [ercItem(g[i]!), ercItem(g[j]!)], g[i]!.sheet);
      }
    }
  }
  // 電源符號之間、電源符號與標籤
  const powers = graph.items.filter((i) => i.kind === 'pin' && i.pin!.isPowerSymbol && i.pin!.implicitNet !== undefined);
  const pByLower = new Map<string, Map<string, GItem>>();
  for (const p of powers) {
    const name = p.pin!.implicitNet!;
    const k = name.toLowerCase();
    let m = pByLower.get(k);
    if (!m) pByLower.set(k, (m = new Map()));
    if (!m.has(name)) m.set(name, p);
  }
  for (const m of pByLower.values()) {
    const pins = [...m.values()];
    for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) c.add('similar_power', 'Power pins are similar (lower/upper case difference only)', [ercItem(pins[i]!), ercItem(pins[j]!)], pins[i]!.sheet);
  }
  for (const l of labels) {
    const m = pByLower.get((l.text ?? '').toLowerCase());
    if (!m) continue;
    for (const [name, p] of m) {
      if (name === l.text) continue;
      c.add('similar_label_and_power', 'Power pin and label are similar (lower/upper case difference only)', [ercItem(p), ercItem(l)], l.sheet);
      break;
    }
  }
}

function singleGlobal(env: ErcEnv): void {
  const count = new Map<string, GItem[]>();
  for (const i of env.graph.items) {
    if (i.kind !== 'global') continue;
    const t = i.text ?? '';
    if (!count.has(t)) count.set(t, []);
    count.get(t)!.push(i);
  }
  for (const list of count.values()) if (list.length === 1) env.c.add('single_global_label', 'Global label only appears once in the schematic', [ercItem(list[0]!)], list[0]!.sheet);
}

/** bus 與 net 的混用、bus entry 的成員檢查。 */
function busChecks(env: ErcEnv, sub: SubGraph): void {
  const { graph, c } = env;
  const labels = sub.items.filter((i) => isLabel(i.kind));
  if (sub.bus) {
    const bus = sub.items.find((i) => i.kind === 'bus');
    if (!bus) return;
    for (const l of labels) {
      if (!expandBusMembers(l.text ?? '', graph.aliases)) c.add('bus_to_net_conflict', 'Invalid connection between bus and net items', [ercItem(l), ercItem(bus)], graph.design.sheets[0]!);
    }
    return;
  }
  const wire = sub.items.find((i) => i.kind === 'wire');
  if (wire) {
    for (const l of labels) {
      if (expandBusMembers(l.text ?? '', graph.aliases)) c.add('bus_to_net_conflict', 'Invalid connection between bus and net items', [ercItem(wire), ercItem(l)], graph.design.sheets[0]!);
    }
  }
}

function onSegment(p: Vec2, w: GItem): boolean {
  const a = w.at;
  const b = w.end!;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y) <= 1.5e-4;
}

/** 由 bus entry 接到 bus 的 net：名稱必須是該 bus 的成員（bus entry 可接在 bus 的任何位置）。 */
function busEntries(env: ErcEnv, items: GItem[]): void {
  const { graph, c } = env;
  const buses = items.filter((i) => i.kind === 'bus');
  const done = new Set<unknown>();
  for (const e of items.filter((i) => i.kind === 'busentry')) {
    if (done.has(e.node)) continue;
    done.add(e.node);
    const ends = items.filter((i) => i.kind === 'busentry' && i.node === e.node);
    if (ends.length !== 2) continue;
    for (const [w, o] of [[ends[0]!, ends[1]!], [ends[1]!, ends[0]!]] as const) {
      const wireSub = w.sub >= 0 ? graph.subs[w.sub] : undefined;
      const bus = buses.find((b) => onSegment(o.at, b));
      if (!wireSub || wireSub.bus || !bus) continue;
      const net = wireSub.drivers.find((d) => d.item && isLabel(d.item.kind));
      if (!net) continue;
      const busSub = graph.subs[bus.sub]!;
      const busLabel = busSub.items.find((i) => isLabel(i.kind));
      const members = new Set<string>();
      for (const l of busSub.items.filter((i) => isLabel(i.kind))) for (const m of expandBusMembers(l.text ?? '', graph.aliases) ?? []) members.add(m);
      if (members.size === 0 || members.has(net.text)) continue;
      const prefix = net.item!.sheet.namePath;
      const at = w.side === 0 ? w.at : o.at;
      c.add('net_not_bus_member', `Net ${prefix}${net.text} is graphically connected to bus ${prefix}${busLabel?.text ?? ''} but is not a member of that bus`, [ercItem(e, { pos: at, description: 'Bus to wire entry' }), ercItem(bus)], e.sheet);
      break;
    }
  }
}

/** 標籤、指示標籤（netclass flag）的 `Netclass` 欄位指到專案裡沒有的網路類別（`undefined_netclass`；沒有給類別清單時不檢查）。 */
function undefinedNetclasses({ graph, ctx, c }: ErcEnv): void {
  const defined = ctx.netclasses;
  if (!defined) return;
  for (const it of graph.items) {
    if (it.kind !== 'label' && it.kind !== 'global' && it.kind !== 'hier' && it.kind !== 'directive') continue;
    const cls = netclassField(it);
    if (cls !== undefined && cls !== '' && cls !== 'Default' && !defined.has(cls)) c.add('undefined_netclass', `Netclass ${cls} is not defined`, [ercItem(it)], it.sheet);
  }
}

/** 標籤的 `Netclass` 欄位值。 */
export function netclassField(it: GItem): string | undefined {
  return it.node.children('property').find((p) => p.argText(0) === 'Netclass')?.argText(1);
}
