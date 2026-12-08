// 封裝的 3D 模型參照（14-F）：`(model "<路徑>" [(hide yes)] [(opacity 0.5000)] (offset (xyz x y z)) (scale (xyz …)) (rotate (xyz …)))`。
// KiCad 10 的 PCB_IO_KICAD_SEXPR 寫法：hide 緊接在檔名後、opacity 不是 1 才寫（小數 4 位）、模型放在封裝最後
// （官方庫 15,468 個封裝的 (hide yes) 都在第二行；opacity 的位數待 rec-fp3d.sh 核對）。
import { SList, list, sym } from '@webos/eda-core';

export type Xyz = [number, number, number];

export interface ModelRef {
  path: string;
  show: boolean;
  /** 0–1 */
  opacity: number;
  offset: Xyz;
  scale: Xyz;
  rotate: Xyz;
}

const xyzOf = (n: SList | undefined, dflt: Xyz): Xyz => {
  const x = n?.child('xyz');
  return x ? [x.argNum(0), x.argNum(1), x.argNum(2)] : dflt;
};

export function readModel(n: SList): ModelRef {
  return {
    path: n.argText(0) ?? '',
    show: !n.flag('hide'),
    opacity: n.has('opacity') ? n.num('opacity', 1) : 1,
    offset: xyzOf(n.child('offset') ?? n.child('at'), [0, 0, 0]),
    scale: xyzOf(n.child('scale'), [1, 1, 1]),
    rotate: xyzOf(n.child('rotate'), [0, 0, 0]),
  };
}

export function readModels(root: SList): ModelRef[] {
  return root.children('model').map(readModel);
}

/** %.10g 再去掉多餘的 0（KiCad 的 FormatDouble2Str）。 */
export function g10(v: number): number {
  return Number(Number(v).toPrecision(10));
}

export function modelNode(m: ModelRef): SList {
  const n = list('model', m.path);
  if (!m.show) n.push(list('hide', sym('yes')));
  if (m.opacity !== 1) n.push(list('opacity', sym(Math.max(0, Math.min(1, m.opacity)).toFixed(4))));
  // -0 照寫（KiCad 改過旋轉後 0 軸會寫成 -0，見 fp-models-tab 的 rotationFromUi）；數字型別的 -0 會被印成 0
  const num = (v: number) => (Object.is(v, -0) ? sym('-0') : g10(v));
  const xyz = (head: string, v: Xyz): SList => list(head, list('xyz', num(v[0]), num(v[1]), num(v[2])));
  n.push(xyz('offset', m.offset), xyz('scale', m.scale), xyz('rotate', m.rotate));
  return n;
}

/** 依清單改寫全部 (model …)：空路徑的不寫（KiCad 也略過）；位置在原本第一個模型處，沒有時放最後。 */
export function writeModels(root: SList, models: readonly ModelRef[]): void {
  const items = root.items;
  let at = items.findIndex((x) => x instanceof SList && x.head === 'model');
  for (let i = items.length - 1; i >= 0; i--) {
    const x = items[i];
    if (x instanceof SList && x.head === 'model') items.splice(i, 1);
  }
  if (at < 0 || at > items.length) at = items.length;
  items.splice(at, 0, ...models.filter((m) => m.path.trim() !== '').map(modelNode));
}

/** 模型路徑的變數：`${KIPRJMOD}`、`${KICAD10_3DMODEL_DIR}`（以及舊名 KICAD9／8／7…_3DMODEL_DIR、KISYS3DMOD）。 */
export function expandModelPath(path: string, vars: Readonly<Record<string, string>>): string {
  return path.replace(/\$\{([A-Za-z0-9_]+)\}|\$\(([A-Za-z0-9_]+)\)/g, (m, a: string | undefined, b: string | undefined) => {
    const k = (a ?? b)!;
    if (vars[k] !== undefined) return vars[k]!;
    if (/^KICAD\d+_3DMODEL_DIR$/.test(k) || k === 'KISYS3DMOD') return vars['KICAD10_3DMODEL_DIR'] ?? m;
    return m;
  });
}

/** 模型檔的種類（只認得 STEP 與 VRML，含 gzip 壓縮的 .stpz／.wrz／.step.gz／.wrl.gz；其他回傳 null）。 */
export function modelKind(path: string): 'step' | 'wrl' | null {
  const ext = path.toLowerCase().replace(/\.gz$/, '').replace(/^.*\./, '');
  if (ext === 'step' || ext === 'stp' || ext === 'stpz') return 'step';
  if (ext === 'wrl' || ext === 'wrz') return 'wrl';
  return null;
}
