import { readSymbolInstance, type SList } from '@webos/eda-core';
import type { Design, SheetInst } from './design';
import type { SchGraph } from './graph';
import { designConnectivity } from './exports';

/** 跨探測訊息協定識別（postMessage 的 `proto` 欄位）。 */
export const XPROBE_PROTO = 'webos.eda.xprobe/1';

/** 訊息裡指向一個設計物件的方式（原理圖與其他 App——例如 PCB——共用）。 */
export type XTarget =
  | { by: 'reference'; ref: string }
  | { by: 'net'; net: string }
  | { by: 'pin'; ref: string; pin: string }
  | { by: 'uuid'; uuid: string }
  | { by: 'sheet'; path: string };

export type XProbeMessage =
  /** 請對方選取（並可捲動到）這些物件。 */
  | { proto: typeof XPROBE_PROTO; kind: 'select'; source: string; targets: XTarget[]; mode?: 'replace' | 'add'; zoom?: boolean }
  /** 請對方清除由跨探測產生的選取／高亮。 */
  | { proto: typeof XPROBE_PROTO; kind: 'clear'; source: string }
  /** 通知對方：我這邊的選取變了。 */
  | { proto: typeof XPROBE_PROTO; kind: 'selected'; source: string; targets: XTarget[] }
  /** 自我介紹與支援的 `by` 種類。 */
  | { proto: typeof XPROBE_PROTO; kind: 'hello'; source: string; accepts: XTarget['by'][] };

const BY: readonly string[] = ['reference', 'net', 'pin', 'uuid', 'sheet'];
const MAX_TARGETS = 10_000;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length <= 4096;

function isTarget(v: unknown): v is XTarget {
  if (typeof v !== 'object' || v === null) return false;
  const t = v as Record<string, unknown>;
  switch (t.by) {
    case 'reference':
      return isStr(t.ref);
    case 'net':
      return isStr(t.net);
    case 'pin':
      return isStr(t.ref) && isStr(t.pin);
    case 'uuid':
      return isStr(t.uuid);
    case 'sheet':
      return isStr(t.path);
    default:
      return false;
  }
}

/** 嚴格檢查收到的資料是否為合法的跨探測訊息（不信任來源；來源的 origin 由呼叫端檢查）。 */
export function isXProbeMessage(v: unknown): v is XProbeMessage {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  if (m.proto !== XPROBE_PROTO || !isStr(m.source)) return false;
  switch (m.kind) {
    case 'clear':
      return true;
    case 'hello':
      return Array.isArray(m.accepts) && m.accepts.length <= BY.length && m.accepts.every((a) => typeof a === 'string' && BY.includes(a));
    case 'select':
    case 'selected':
      return (
        Array.isArray(m.targets) &&
        m.targets.length <= MAX_TARGETS &&
        m.targets.every(isTarget) &&
        (m.mode === undefined || m.mode === 'replace' || m.mode === 'add') &&
        (m.zoom === undefined || typeof m.zoom === 'boolean')
      );
    default:
      return false;
  }
}

export interface PostTarget {
  postMessage(message: unknown, targetOrigin: string): void;
}

/** 送出跨探測訊息；`origin` 必須是明確的來源（不要用 `*`）。 */
export function postXProbe(target: PostTarget, msg: XProbeMessage, origin: string): void {
  if (origin === '*') throw new Error('xprobe: a concrete target origin is required');
  target.postMessage(msg, origin);
}

/** 解析結果：目標對應到的文件節點與所在圖紙。 */
export interface ResolvedTarget {
  target: XTarget;
  nodes: SList[];
  sheet?: SheetInst;
}

/** 在原理圖設計內找出目標物件（參考編號→符號；網路→標籤與接在上面的符號；腳位→符號；uuid；圖紙）。 */
export function resolveTargets(design: Design, graph: SchGraph, targets: readonly XTarget[]): ResolvedTarget[] {
  const out: ResolvedTarget[] = [];
  let conn: ReturnType<typeof designConnectivity> | undefined;
  for (const t of targets) {
    const r: ResolvedTarget = { target: t, nodes: [] };
    switch (t.by) {
      case 'reference':
      case 'pin': {
        for (const inst of design.sheets) {
          for (const n of inst.doc.symbolNodes()) {
            const s = readSymbolInstance(n);
            const ref = s.instances.find((i) => i.path === inst.instancePath)?.reference ?? s.properties.get('Reference');
            if (ref === t.ref) {
              r.nodes.push(n);
              r.sheet ??= inst;
            }
          }
        }
        break;
      }
      case 'net': {
        conn ??= designConnectivity(design, { includeOffBoard: true });
        const net = conn.nets.find((n) => n.name === t.net);
        if (net) {
          const refs = new Set(net.pins.map((p) => p.ref));
          for (const it of graph.items) {
            if (it.kind === 'pin' && refs.has(it.pin!.ref) && net.pins.some((p) => p.ref === it.pin!.ref && p.number === it.pin!.number)) {
              r.nodes.push(it.node);
              r.sheet ??= it.sheet;
            }
          }
          for (const l of net.labels) {
            const it = graph.items.find((x) => x.text === l.text && Math.abs(x.at.x - l.at.x) < 1e-6 && Math.abs(x.at.y - l.at.y) < 1e-6);
            if (it) r.nodes.push(it.node);
          }
        }
        break;
      }
      case 'uuid': {
        for (const inst of design.sheets) {
          const n = inst.doc.findByUuid(t.uuid);
          if (n) {
            r.nodes.push(n);
            r.sheet = inst;
            break;
          }
        }
        break;
      }
      case 'sheet': {
        r.sheet = design.sheets.find((s) => s.namePath === t.path || s.instancePath === t.path);
        break;
      }
    }
    out.push(r);
  }
  return out;
}

/** 把選取的節點描述成跨探測目標（符號→參考編號；標籤→網路名稱；其他→uuid）。 */
export function describeNodes(nodes: readonly SList[]): XTarget[] {
  const out: XTarget[] = [];
  for (const n of nodes) {
    if (n.head === 'symbol') {
      const ref = n.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1);
      if (ref && !ref.startsWith('#')) out.push({ by: 'reference', ref });
      else if (n.text('uuid')) out.push({ by: 'uuid', uuid: n.text('uuid')! });
    } else if (n.head === 'label' || n.head === 'global_label' || n.head === 'hierarchical_label') {
      const text = n.argText(0);
      if (text) out.push({ by: 'net', net: text });
    } else if (n.text('uuid')) out.push({ by: 'uuid', uuid: n.text('uuid')! });
  }
  return out;
}

export interface XProbeHooks {
  /** 選取（並依 `zoom` 捲動到）解析出的節點。 */
  select(resolved: ResolvedTarget[], o: { mode: 'replace' | 'add'; zoom: boolean }): void;
  clear(): void;
}

/** 原理圖端的跨探測：收到訊息時解析目標並呼叫 hooks，並提供把選取轉成訊息的方法。 */
export class XProbeSchematic {
  constructor(
    private readonly state: () => { design: Design; graph: SchGraph },
    private readonly hooks: XProbeHooks,
    readonly source = 'schematic',
  ) {}

  hello(): XProbeMessage {
    return { proto: XPROBE_PROTO, kind: 'hello', source: this.source, accepts: ['reference', 'net', 'pin', 'uuid', 'sheet'] };
  }

  /** 處理收到的資料；不是合法訊息或不處理的種類回傳 false。 */
  handle(data: unknown): boolean {
    if (!isXProbeMessage(data)) return false;
    if (data.source === this.source) return false;
    if (data.kind === 'clear') {
      this.hooks.clear();
      return true;
    }
    if (data.kind === 'select') {
      const { design, graph } = this.state();
      this.hooks.select(resolveTargets(design, graph, data.targets), { mode: data.mode ?? 'replace', zoom: data.zoom ?? true });
      return true;
    }
    return false;
  }

  /** 選取變更時送給對方的訊息。 */
  selected(nodes: readonly SList[]): XProbeMessage {
    return { proto: XPROBE_PROTO, kind: 'selected', source: this.source, targets: describeNodes(nodes) };
  }
}
