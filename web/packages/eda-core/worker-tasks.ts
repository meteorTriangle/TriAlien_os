import { withTransfer, type TaskHandler } from '@webos/worker';
import { buildPcbConnectivity } from './connectivity/pcb';
import { buildSchConnectivity } from './connectivity/schematic';
import { Netlist } from './formats/netlist';
import { BoardDoc } from './model/board';
import { SchematicDoc } from './model/schematic';
import { parse } from './sexpr/parse';
import { decodeTree, encodeTree, transferablesOf, type EncodedTree } from './sexpr/codec';
import { serializeBytes } from './sexpr/serialize';
import { kindOfRoot } from './model/document';

/** 輸入文字：字串或 UTF-8 位元組。 */
export type TextInput = { text: string } | { bytes: ArrayBuffer | Uint8Array };

const decoder = new TextDecoder();
const textOf = (p: TextInput): string => ('text' in p ? p.text : decoder.decode(p.bytes instanceof Uint8Array ? p.bytes : new Uint8Array(p.bytes)));

export interface ParseResult {
  kind: string | undefined;
  head: string;
  version: number;
  tree: EncodedTree;
  /** 解析（含編碼）耗時，毫秒。 */
  ms: number;
}

export interface SchConnectivityResult {
  nets: { code: number; name: string; auto: boolean; pins: { ref: string; number: string; name: string; type: string; sheetPath: string }[] }[];
  pinNet: [string, string][];
  warnings: string[];
  sheetInstances: number;
}

export interface BoardSummary {
  version: number;
  layers: { id: number; name: string; type: string }[];
  counts: { footprints: number; pads: number; tracks: number; vias: number; zones: number; graphics: number; nets: number };
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  outline: number;
  connectivity: { nets: number; islands: number; unconnected: number };
  /** 飛線（未連接的焊盤對）。 */
  unconnected: { net: string; from: string; to: string; length: number }[];
  ms: number;
}

/** Worker 任務：全部是純函式（可在測試中直接呼叫）。 */
export const edaTasks = {
  /** 解析 S-expression 檔並以 Transferable 回傳扁平編碼的樹。 */
  'eda.parse': (p: TextInput): unknown => {
    const t0 = performance.now();
    const root = parse(textOf(p));
    const tree = encodeTree(root);
    const r: ParseResult = { kind: kindOfRoot(root), head: root.head, version: root.num('version', 0), tree, ms: performance.now() - t0 };
    return withTransfer(r, transferablesOf(tree));
  },
  /** 扁平編碼的樹 → UTF-8 位元組（KiCad 版面）。 */
  'eda.serialize': (p: { tree: EncodedTree }): unknown => {
    const bytes = serializeBytes(decodeTree(p.tree));
    const copy = bytes.slice();
    return withTransfer({ bytes: copy }, [copy.buffer as ArrayBuffer]);
  },
  /** 解析後重新序列化並比對（回傳是否位元組相同），供基準測試與診斷。 */
  'eda.roundtrip': (p: TextInput): { identical: boolean; parseMs: number; serializeMs: number; bytes: number } => {
    const text = textOf(p);
    const t0 = performance.now();
    const root = parse(text);
    const t1 = performance.now();
    const out = serializeBytes(root);
    const t2 = performance.now();
    return { identical: out.length === new TextEncoder().encode(text).length && decoder.decode(out) === text, parseMs: t1 - t0, serializeMs: t2 - t1, bytes: out.length };
  },
  /** 電路板摘要＋銅箔連通性（飛線）。 */
  'eda.board': (p: TextInput & { tolerance?: number }): BoardSummary => {
    const t0 = performance.now();
    const doc = BoardDoc.parse(textOf(p));
    const shape = doc.shape();
    const conn = buildPcbConnectivity(shape, { tolerance: p.tolerance });
    return {
      version: shape.version,
      layers: shape.layers.map((l) => ({ id: l.id, name: l.name, type: l.type })),
      counts: {
        footprints: shape.footprints.length,
        pads: shape.footprints.reduce((a, f) => a + f.pads.length, 0),
        tracks: shape.tracks.length,
        vias: shape.vias.length,
        zones: shape.zones.length,
        graphics: shape.graphics.length,
        nets: conn.stats.nets,
      },
      bbox: shape.bbox,
      outline: shape.outline.length,
      connectivity: { nets: conn.stats.nets, islands: conn.stats.islands, unconnected: conn.stats.unconnected },
      unconnected: conn.unconnected.map((e) => ({ net: e.net, from: e.from.id, to: e.to.id, length: e.length })),
      ms: performance.now() - t0,
    };
  },
  /** 原理圖 net 連通性。`sheets` 為「Sheetfile 名稱 → 檔案內容」。 */
  'eda.schConnectivity': (p: { text: string; sheets?: Record<string, string>; projectName?: string }): SchConnectivityResult => {
    const cache = new Map<string, SchematicDoc | undefined>();
    const sheets = p.sheets ?? Object.create(null);
    const load = (f: string): SchematicDoc | undefined => {
      if (!cache.has(f)) cache.set(f, Object.hasOwn(sheets, f) ? SchematicDoc.parse(sheets[f]!) : undefined);
      return cache.get(f);
    };
    const r = buildSchConnectivity(SchematicDoc.parse(p.text), { loadSheet: load, projectName: p.projectName });
    return {
      nets: r.nets.map((n) => ({ code: n.code, name: n.name, auto: n.auto, pins: n.pins.map((x) => ({ ref: x.ref, number: x.number, name: x.name, type: x.type, sheetPath: x.sheetPath })) })),
      pinNet: [...r.pinNet],
      warnings: r.warnings,
      sheetInstances: r.sheetInstances,
    };
  },
  /** 網表 → 純資料。 */
  'eda.netlist': (p: { text: string }): { nets: ReturnType<Netlist['nets']>; components: { ref: string; value: string; footprint: string }[] } => {
    const n = Netlist.parse(p.text);
    return { nets: n.nets(), components: n.components().map((c) => ({ ref: c.ref, value: c.value, footprint: c.footprint })) };
  },
} satisfies Record<string, TaskHandler>;

