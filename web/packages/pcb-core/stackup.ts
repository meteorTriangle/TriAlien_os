// 板子的實體疊層（15-G：Board Setup › Physical Stackup／Board Finish）：.kicad_pcb 的 (setup (stackup …))。
// 寫法照 KiCad 10.0.8 存出的檔（rec-pcb20 physical／hatch、kicad-corpus）：
//   (layer "F.Mask" (type "Top Solder Mask") (color "Green") (thickness 0.01))
//   (layer "dielectric 1" (type "core") (color …) (thickness 1.51 locked) (material "FR4") (epsilon_r 4.5) (loss_tangent 0.02)
//          addsublayer (color …) (thickness …) …)
//   (copper_finish "None") (dielectric_constraints no) [(edge_connector …)] [(castellated_pads yes)] [(edge_plating yes)]
// 每層的屬性順序：type、color、thickness（鎖定時後面加 locked）、material、epsilon_r、loss_tangent；
// 介電層的子層之間是 addsublayer 這個裸字。
import { SList, isList, isSym, list, sym, type Node } from '@webos/eda-core';

export interface StackupProps {
  color?: string;
  thickness?: number;
  locked?: boolean;
  material?: string;
  epsilonR?: number;
  lossTangent?: number;
}

export interface StackupLayer {
  /** "F.Cu"、"dielectric 1"、"F.Mask"… */
  name: string;
  /** "copper"、"core"、"prepreg"、"Top Solder Mask"… */
  type: string;
  /** 介電層可以有多個子層（addsublayer）；其他層只有一個。 */
  subs: StackupProps[];
}

export type EdgeConnector = 'no' | 'yes' | 'bevelled';

export interface Stackup {
  layers: StackupLayer[];
  copperFinish: string;
  dielectricConstraints: boolean;
  edgeConnector: EdgeConnector;
  castellatedPads: boolean;
  edgePlating: boolean;
}

export const isDielectric = (t: string): boolean => t === 'core' || t === 'prepreg';

const atomStr = (n: Node | undefined): string | undefined => (typeof n === 'string' ? n : isSym(n) ? n.text : typeof n === 'number' ? String(n) : undefined);

/** 讀 (stackup …)；沒有時 null。 */
export function readStackup(setup: SList | undefined): Stackup | null {
  const st = setup?.child('stackup');
  if (!st) return null;
  const layers: StackupLayer[] = [];
  for (const l of st.children('layer')) {
    const layer: StackupLayer = { name: l.argText(0) ?? '', type: '', subs: [{}] };
    let cur = layer.subs[0]!;
    for (const it of l.items.slice(2)) {
      if (isSym(it) && it.text === 'addsublayer') {
        cur = {};
        layer.subs.push(cur);
        continue;
      }
      if (!isList(it)) continue;
      const v = it.arg(0);
      switch (it.head) {
        case 'type':
          layer.type = atomStr(v) ?? '';
          break;
        case 'color':
          cur.color = atomStr(v);
          break;
        case 'thickness':
          cur.thickness = Number(atomStr(v));
          if (it.items.some((x, i) => i > 1 && isSym(x) && x.text === 'locked')) cur.locked = true;
          break;
        case 'material':
          cur.material = atomStr(v);
          break;
        case 'epsilon_r':
          cur.epsilonR = Number(atomStr(v));
          break;
        case 'loss_tangent':
          cur.lossTangent = Number(atomStr(v));
          break;
      }
    }
    layers.push(layer);
  }
  const ec = st.text('edge_connector');
  return {
    layers,
    copperFinish: st.text('copper_finish') ?? 'None',
    dielectricConstraints: st.flag('dielectric_constraints'),
    edgeConnector: ec === 'bevelled' ? 'bevelled' : ec === 'yes' ? 'yes' : 'no',
    castellatedPads: st.flag('castellated_pads'),
    edgePlating: st.flag('edge_plating'),
  };
}

const yn = (b: boolean) => sym(b ? 'yes' : 'no');

/** (stackup …) 節點。 */
export function stackupNode(s: Stackup): SList {
  const out = list('stackup');
  for (const l of s.layers) {
    const n = list('layer', l.name, list('type', l.type));
    l.subs.forEach((p, i) => {
      if (i > 0) n.push(sym('addsublayer'));
      if (p.color !== undefined) n.push(list('color', p.color));
      if (p.thickness !== undefined) n.push(p.locked ? list('thickness', p.thickness, sym('locked')) : list('thickness', p.thickness));
      if (p.material !== undefined) n.push(list('material', p.material));
      if (p.epsilonR !== undefined) n.push(list('epsilon_r', p.epsilonR));
      if (p.lossTangent !== undefined) n.push(list('loss_tangent', p.lossTangent));
    });
    out.push(n);
  }
  out.push(list('copper_finish', s.copperFinish), list('dielectric_constraints', yn(s.dielectricConstraints)));
  if (s.edgeConnector !== 'no') out.push(list('edge_connector', sym(s.edgeConnector)));
  if (s.castellatedPads) out.push(list('castellated_pads', sym('yes')));
  if (s.edgePlating) out.push(list('edge_plating', sym('yes')));
  return out;
}

/** 把 (stackup …) 放回 setup（KiCad 把它放在 setup 的第一個）。 */
export function writeStackup(setup: SList, s: Stackup): void {
  const n = stackupNode(s);
  const i = setup.items.findIndex((x, k) => k > 0 && isList(x) && x.head === 'stackup');
  if (i > 0) setup.items[i] = n;
  else setup.items.splice(1, 0, n);
}

/** 疊層的總厚度（mm）：所有層、子層的 thickness 加起來。 */
export function stackupThickness(s: Stackup): number {
  let t = 0;
  for (const l of s.layers) for (const p of l.subs) t += p.thickness ?? 0;
  return Math.round(t * 1e6) / 1e6;
}

/**
 * 板子沒有 (stackup) 時 KiCad 的預設疊層（rec-pcb20 physical、rec-pcb21 cu4／cu6）：
 * 有的層才列（F.SilkS、F.Paste、F.Mask、銅與介電層、B.Mask、B.Paste、B.SilkS），阻焊 0.01、銅 0.035；
 * 兩層板的介電層是 core（板厚 − 銅 − 阻焊）；四層以上奇數號 prepreg 0.1、偶數號 core（平分剩下的厚度）；
 * 介電層 FR4、εr 4.5、tanδ 0.02。`copper` 是由上到下的銅層名稱。
 */
export function defaultStackup(copper: readonly string[], boardThickness: number, has: (canonical: string) => boolean = () => true): Stackup {
  const n = copper.length;
  const masks = (has('F.Mask') ? 0.01 : 0) + (has('B.Mask') ? 0.01 : 0);
  const prepregs = n > 2 ? Math.floor(n / 2) : 0;
  const cores = n - 1 - prepregs;
  const coreT = cores > 0 ? Math.round(((boardThickness - n * 0.035 - masks - prepregs * 0.1) / cores) * 1e6) / 1e6 : 0;
  const layers: StackupLayer[] = [];
  const add = (name: string, type: string, p: StackupProps = {}) => {
    if (has(name) || type === 'copper' || isDielectric(type)) layers.push({ name, type, subs: [p] });
  };
  add('F.SilkS', 'Top Silk Screen');
  add('F.Paste', 'Top Solder Paste');
  add('F.Mask', 'Top Solder Mask', { thickness: 0.01 });
  copper.forEach((c, i) => {
    add(c, 'copper', { thickness: 0.035 });
    if (i === n - 1) return;
    const core = n === 2 || (i + 1) % 2 === 0;
    add(`dielectric ${i + 1}`, core ? 'core' : 'prepreg', { thickness: core ? coreT : 0.1, material: 'FR4', epsilonR: 4.5, lossTangent: 0.02 });
  });
  add('B.Mask', 'Bottom Solder Mask', { thickness: 0.01 });
  add('B.Paste', 'Bottom Solder Paste');
  add('B.SilkS', 'Bottom Silk Screen');
  return { layers, copperFinish: 'None', dielectricConstraints: false, edgeConnector: 'no', castellatedPads: false, edgePlating: false };
}
