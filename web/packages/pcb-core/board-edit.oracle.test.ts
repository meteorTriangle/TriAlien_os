// 編輯運算與 KiCad 10.0.8 的逐位元組比對（15-C，D15-5）。
// fixtures/edit/<板>/<運算>.kicad_pcb 是 `scripts/kicad-oracle/pcb_edit.py`（pcbnew 模組）對 fixtures/<板>.kicad_pcb
// 做同一種運算後存出的檔；這裡用 board-edit.ts 的運算做同樣的事，排序（save-order.ts）後序列化，必須一字不差。
// 標註（dimension）在旋轉／翻面時 KiCad 會重算文字位置與數值（15-D 再補），那幾個運算比對時拿掉標註節點。
// 重新產生答案：在 fixtures/ 執行 `scripts/kicad-py-docker.sh pcb_edit.py <板>.kicad_pcb edit/<板> <運算…>`（pcb_edit.py 先複製進來）。
import { describe, expect, it } from 'vitest';
import { parse, serialize, SList } from '@webos/eda-core';
import { env, fs, path } from '@webos/eda-core/testing/env';
import { childPosition, editCtx, normalizeLoaded, opMm, transformChild, transformItem, type BoardOp, type EditCtx } from './board-edit';
import { netCodes, sortForSave } from './save-order';

const FIX = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures');
const BOARDS = ['closeup', 'editlab', 'padlab', 'dimlab'];

const TRACKS = new Set(['segment', 'arc', 'via']);
const FOOTPRINT = (n: SList): boolean => n.head === 'footprint';
const OTHER = (n: SList): boolean => !FOOTPRINT(n) && n.head !== 'group' && ITEM.has(n.head);
const ITEM = new Set(['footprint', 'segment', 'arc', 'via', 'zone', 'gr_line', 'gr_rect', 'gr_circle', 'gr_arc', 'gr_poly', 'gr_curve', 'gr_text', 'gr_text_box', 'dimension', 'target', 'image']);

const at = (fp: SList): { x: number; y: number } => {
  const a = fp.child('at')!;
  return { x: a.argNum(0), y: a.argNum(1) };
};

/** 與 pcb_edit.py 的 `run(b, op)` 相同的運算。 */
function run(root: SList, op: string, ctx: EditCtx): void {
  const items = root.lists();
  const fps = items.filter(FOOTPRINT);
  const others = items.filter(OTHER);
  const each = (xs: SList[], f: (n: SList) => BoardOp): void => xs.forEach((n) => transformItem(n, f(n), ctx));
  if (op.includes('+')) {
    for (const o of op.split('+')) run(root, o, ctx);
    return;
  }
  if (op === 'save') return;
  if (op === 'fp-rot30x3') {
    for (let i = 0; i < 3; i++) each(fps, (f) => opMm.rotate(at(f).x, at(f).y, 30));
  } else if (op === 'fp-flip-rot30') {
    for (const f of fps) {
      transformItem(f, opMm.flip(at(f).x, at(f).y, 'tb'), ctx);
      transformItem(f, opMm.rotate(at(f).x, at(f).y, 30), ctx);
    }
  } else if (op.startsWith('fp-rot')) {
    const a = Number(op.slice('fp-rot'.length));
    each(fps, (f) => opMm.rotate(at(f).x, at(f).y, a));
  } else if (op === 'fp-flip-tb' || op === 'fp-flip-lr') {
    each(fps, (f) => opMm.flip(at(f).x, at(f).y, op === 'fp-flip-tb' ? 'tb' : 'lr'));
  } else if (op === 'fp-pivot90') {
    each(fps, () => opMm.rotate(100, 100, 90));
  } else if (op === 'move') {
    each([...fps, ...others], () => opMm.move(1.27, -2.54));
  } else if (op.startsWith('items-rot')) {
    const a = Number(op.slice('items-rot'.length));
    each(others, () => opMm.rotate(150, 150, a));
  } else if (op === 'items-flip-tb' || op === 'items-flip-lr') {
    each(others, () => opMm.flip(150, 150, op === 'items-flip-tb' ? 'tb' : 'lr'));
  } else if (op === 'delete-tracks') {
    for (const t of items) if (TRACKS.has(t.head)) root.remove(t);
  } else if (op.startsWith('pad-rot') || op.startsWith('text-rot')) {
    const a = Number(op.slice(op.indexOf('rot') + 3));
    for (const [f, c] of children(fps, op.startsWith('pad'))) {
      const p = childPosition(f, c)!;
      transformChild(f, c, { k: 'rotate', c: p, deg: a }, ctx);
    }
  } else if (op === 'pad-move' || op === 'text-move') {
    for (const [f, c] of children(fps, op === 'pad-move')) transformChild(f, c, opMm.move(0.5, -0.25), ctx);
  } else throw new Error('unknown op ' + op);
}

/** pcb_edit.py 的 pads()／texts()：每個封裝的焊盤，或 Reference、Value 欄位與 fp_text。 */
function children(fps: SList[], pads: boolean): [SList, SList][] {
  const out: [SList, SList][] = [];
  for (const f of fps) {
    for (const c of f.lists()) {
      const field = c.head === 'property' && ['Reference', 'Value'].includes(c.argText(0) ?? '');
      if (pads ? c.head === 'pad' : field || c.head === 'fp_text') out.push([f, c]);
    }
  }
  return out;
}

/**
 * 已知差異（D15-8）：非 90° 倍數旋轉後，對齊標註文字的位置差 1 nm、角度差約 5e-6°——KiCad 的橫桿有一端差 1 nm，
 * 規則還沒找到。只容許標註文字 `(at x y a)` 這一行在這個範圍內不同，其餘逐位元組相同。
 */
function nearlySame(a: string, b: string): boolean {
  const x = a.split('\n');
  const y = b.split('\n');
  if (x.length !== y.length) return false;
  const AT = /^\t\t\t\(at (\S+) (\S+) (\S+)\)$/;
  for (let i = 0; i < x.length; i++) {
    if (x[i] === y[i]) continue;
    const p = AT.exec(x[i]!);
    const q = AT.exec(y[i]!);
    if (!p || !q || !/^\t\t\(gr_text /.test(x[i - 1] ?? '')) return false;
    const d = [1, 2, 3].map((k) => Math.abs(Number(p[k]) - Number(q[k])));
    if (d[0]! > 1.5e-6 || d[1]! > 1.5e-6 || d[2]! > 1e-5) return false;
  }
  return true;
}

function ours(board: string, op: string): SList {
  const root = parse(fs.readFileSync(path.join(FIX, `${board}.kicad_pcb`), 'utf8'));
  const nets = netCodes(root);
  const ctx = editCtx(root);
  normalizeLoaded(root, ctx);
  run(root, op, ctx);
  sortForSave(root, nets);
  return root;
}

/** 第一個不同的行（附前後各兩行），失敗訊息用。 */
function firstDiff(a: string, b: string): string {
  const x = a.split('\n');
  const y = b.split('\n');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] !== y[i]) return `line ${i + 1}\n  ours:  ${x.slice(Math.max(0, i - 2), i + 3).join('\n         ')}\n  kicad: ${y.slice(Math.max(0, i - 2), i + 3).join('\n         ')}`;
  }
  return '';
}

for (const board of BOARDS) {
  const dir = path.join(FIX, 'edit', board);
  const ops = fs.readdirSync(dir, { withFileTypes: true }).map((e) => e.name).filter((f) => f.endsWith('.kicad_pcb')).map((f) => f.slice(0, -'.kicad_pcb'.length)).sort();
  describe(`board edit vs KiCad 10.0.8: ${board}`, () => {
    it('has the KiCad answers', () => expect(ops.length).toBeGreaterThanOrEqual(board === 'dimlab' ? 9 : 15));
    for (const op of ops) {
      it(op, () => {
        const want = fs.readFileSync(path.join(dir, `${op}.kicad_pcb`), 'utf8');
        const got = ours(board, op);
        const a = serialize(got);
        const b = want;
        const dump = env('PCB_EDIT_DUMP');
        if (dump && a !== b) {
          fs.mkdirSync(path.join(dump, board), { recursive: true });
          fs.writeFileSync(path.join(dump, board, `${op}.ours`), a);
          fs.writeFileSync(path.join(dump, board, `${op}.kicad`), b);
        }
        if (a !== b && !(/rot30/.test(op) && nearlySame(a, b))) expect.fail(`${board}/${op} differs from KiCad at ${firstDiff(a, b)}`);
      });
    }
  });
}
