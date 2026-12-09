// PCB 的設計區塊（15-H3b，D15-28）：存成區塊（Save Board／Selection as Design Block、Save to Linked Design Block）、
// 區塊的說明檔與放置。規則取自 KiCad 10.0.8 的錄製（scripts/kicad10-ui/dialogs/rec-pcb37～43.sh），沒有量到的寫「推定」。
//
// 檔案：`<庫>.kicad_blocks/<名稱>.kicad_block/<名稱>.kicad_pcb` 與 `<名稱>.json`。
// - .kicad_pcb 是一般的存檔（表頭、層、setup 都和板子相同），只留要存的頂層物件；物件的 uuid 與網路名稱照舊
//   （rec-pcb41 savesel：只選 P1 存出的檔與整塊板存檔的 P1 那段相同；saveboard：整塊板存出的檔與存檔相同）。
// - .json：`{\n"description": "…",\n"keywords": "…",\n"fields": {…}\n}`，結尾沒有換行（rec-pcb41）。
import { SList, list, newUuid, serialize } from '@webos/eda-core';
import { isBoardItem, sortForSave } from './save-order';
import { groupIndex, groupMembers, groupTree, makeGroup, setGroupLibId, setGroupMembers, setGroupName } from './groups';
import { cloneWithNewUuids, footprintPlacement, placeItemAt, refOf, selectionItemBox } from './placement';
import type { Pt } from './kicad-num';
import { normalizeAfterEdit, transformItem, type EditCtx } from './board-edit';
import { netMap, netOf, trackInside, type McOps } from './multichannel';
import { setTrackNet } from './net-propagate';

export const DBLOCK_LIB_EXT = '.kicad_blocks';
export const DBLOCK_EXT = '.kicad_block';
export const DBLOCK_TABLE = 'design-block-lib-table';

export interface BlockMeta {
  description: string;
  keywords: string;
  /** Default Fields（名稱、值），順序照對話框。 */
  fields: [string, string][];
}

const jstr = (s: string): string => JSON.stringify(s);

/** 區塊的 .json（rec-pcb41：沒有欄位時 `"fields": {}`；有欄位時的格式見 rec-pcb42 bprops）。 */
export function blockJson(m: BlockMeta): string {
  const fields = m.fields.length ? `{\n${m.fields.map(([k, v]) => `${jstr(k)}: ${jstr(v)}`).join(',\n')}\n}` : '{}';
  return `{\n"description": ${jstr(m.description)},\n"keywords": ${jstr(m.keywords)},\n"fields": ${fields}\n}`;
}

export function parseBlockJson(text: string): BlockMeta {
  try {
    const j = JSON.parse(text) as { description?: unknown; keywords?: unknown; fields?: unknown };
    const fields = j.fields && typeof j.fields === 'object' ? Object.entries(j.fields as Record<string, unknown>).map(([k, v]): [string, string] => [k, String(v ?? '')]) : [];
    return { description: String(j.description ?? ''), keywords: String(j.keywords ?? ''), fields };
  } catch {
    return { description: '', keywords: '', fields: [] };
  }
}

const uuidOf = (n: SList): string => n.text('uuid') ?? '';

/**
 * 要存進區塊的頂層物件：選到的物件，群組連同底下所有成員與子群組。`items` 為 undefined 時是整塊板（Save Board as Design Block）。
 */
export function blockItems(root: SList, items?: readonly SList[]): SList[] {
  const all = root.lists().filter(isBoardItem);
  if (!items) return all;
  const idx = groupIndex(root);
  const keep = new Set<SList>();
  for (const n of items) {
    if (n.head === 'group') {
      for (const g of groupTree(idx, n)) {
        keep.add(g);
        for (const u of groupMembers(g)) {
          const m = idx.byUuid.get(u);
          if (m) keep.add(m);
        }
      }
    } else keep.add(n);
  }
  return all.filter((n) => keep.has(n));
}

/**
 * 區塊的 .kicad_pcb：板子的複本只留 `keep` 的頂層物件，再照存檔的規則排序。`dropGroups` 是不寫進區塊的群組
 * （Save to Linked Design Block：連結的群組本身不寫，底下的子群組照寫，rec-pcb42 savelinked）。
 * `selection`（存選取、存回連結的區塊、從選取更新）時封裝的欄位（property）換新的 uuid，其他物件與封裝內的焊盤、圖形照舊；
 * 存整塊板時全部照舊（rec-pcb41 savesel、rec-pcb42 savelinked、rec-pcb43 blk3：只有 Reference／Value／Datasheet／Description 的 uuid 不同）。
 */
export function blockBoardText(root: SList, keep: readonly SList[], nets: Map<string, number>, dropGroups: readonly SList[] = [], selection = false): string {
  const want = new Set(keep);
  for (const g of dropGroups) want.delete(g);
  const out = root.clone();
  // 複本裡的節點和原本的一一對應（clone 保持順序）
  const src = root.items;
  const kept = out.items.filter((c, i) => !(c instanceof SList) || !isBoardItem(c) || want.has(src[i] as SList));
  out.items.splice(0, out.items.length, ...kept);
  if (selection)
    for (const fp of out.children('footprint'))
      for (const p of fp.children('property')) {
        const u = p.child('uuid');
        if (u) u.items.splice(1, u.items.length - 1, newUuid());
      }
  // 群組只留還在檔案裡的成員（推定：區塊裡沒有成員不在檔案裡的群組）
  const present = new Set(out.lists().map(uuidOf).filter((u) => u));
  for (const g of out.lists()) if (g.head === 'group') setGroupMembers(g, groupMembers(g).filter((u) => present.has(u)));
  sortForSave(out, nets);
  return serialize(out);
}

/**
 * Save Selection as Design Block 之後，選到的物件在板上變成一個群組，名稱是區塊名稱、Library link 是 `庫:區塊`
 * （rec-pcb41 savesel：只選 P1 存區塊後，存檔多了 `(group "blk1" (lib_id "TestBlocks:blk1") (members P1))`）。
 * 選到的剛好是一個群組時改這個群組的名稱與連結（推定）。回傳新的群組（沿用既有群組時為 undefined）。
 */
export function linkSelectionGroup(items: readonly SList[], libId: string, name: string): { group: SList; created: boolean } {
  if (items.length === 1 && items[0]!.head === 'group') {
    const g = items[0]!;
    setGroupName(g, name);
    setGroupLibId(g, libId);
    return { group: g, created: false };
  }
  const g = makeGroup(items.map(uuidOf).filter((u) => u), name);
  setGroupLibId(g, libId);
  return { group: g, created: true };
}

/** 區塊檔裡的頂層物件（不含表頭）。 */
export function blockContents(blockRoot: SList): SList[] {
  return blockRoot.lists().filter(isBoardItem);
}

/**
 * 放置用的複本：每個物件的 uuid 換新（群組的成員跟著換），網路名稱、參考編號照舊
 * （rec-pcb41 place：P1 放下後仍是 P1、焊盤仍是 N3；rec-pcb42 placemulti：P1、P2、B1 都照舊，Keep annotations 沒勾也一樣）。
 * 多於一個物件且 `asGroup` 時再包一個群組，名稱是區塊名稱、Library link 是 `庫:區塊`（rec-pcb42 placemulti）；
 * 只有一個物件時不包群組（rec-pcb41 place：勾著 Place as group 放 blk1 也沒有群組）。
 */
export function blockCopies(blockRoot: SList, opts: { asGroup: boolean; libId: string; name: string }): { nodes: SList[]; top: SList[]; group?: SList } {
  const src = blockContents(blockRoot);
  const map = new Map<string, string>();
  const nodes = src.map((n) => {
    const c = n.clone();
    const walk = (x: SList): void => {
      for (const k of x.lists()) {
        if (k.head === 'uuid' || k.head === 'tstamp') {
          const old = String(k.argText(0) ?? '');
          const fresh = newUuid();
          if (x === c && old) map.set(old, fresh);
          k.items.splice(1, k.items.length - 1, fresh);
        } else walk(k);
      }
    };
    walk(c);
    return c;
  });
  for (const g of nodes) if (g.head === 'group') setGroupMembers(g, groupMembers(g).map((u) => map.get(u) ?? u));
  // 頂層：不在任何群組裡的物件與群組
  const inGroup = new Set(nodes.filter((n) => n.head === 'group').flatMap((g) => groupMembers(g)));
  const top = nodes.filter((n) => !inGroup.has(uuidOf(n)));
  if (opts.asGroup && top.length > 1) {
    const g = makeGroup(top.map(uuidOf), opts.name);
    setGroupLibId(g, opts.libId);
    return { nodes: [...nodes, g], top: [g], group: g };
  }
  return { nodes, top };
}

/** KiCad 物件的位置（GetPosition）：封裝、過孔、文字是 (at)；走線、線、矩形是起點；圓是圓心；弧、多邊形、覆銅取第一點（推定）。 */
function kicadPosition(n: SList): Pt | undefined {
  const pt = (h: SList | undefined): Pt | undefined => (h ? { x: Math.round(h.argNum(0) * 1e6), y: Math.round(h.argNum(1) * 1e6) } : undefined);
  switch (n.head) {
    case 'footprint':
    case 'via':
    case 'gr_text':
    case 'target':
    case 'image':
    case 'barcode':
      return pt(n.child('at'));
    case 'gr_circle':
      return pt(n.child('center'));
    case 'gr_poly':
    case 'zone': {
      const pts = (n.head === 'zone' ? n.child('polygon') : n)?.child('pts');
      return pt(pts?.children('xy')[0]);
    }
    default:
      return pt(n.child('start'));
  }
}

/**
 * 放置時跟著游標的參考點（nm）：外框（KiCad 的 GetBoundingBox）最左邊的物件的位置；一樣左時取上面的（推定）。
 * rec-pcb41 place：只有 P1，放置點 (95, 106) 在游標上；rec-pcb42 placemulti：最左的是板框矩形，起點 (90, 90) 落在游標 (97, 92.5)；
 * rec-pcb44 anchor：P1 與微孔 (107, 95)，P1 比較左，P1 的 (95, 106) 落在游標 (100, 100)（外框最上面的是微孔，所以不是比 y）。
 */
export function blockAnchor(nodes: readonly SList[]): Pt | undefined {
  let best: { box: { minX: number; minY: number }; n: SList } | undefined;
  for (const n of nodes) {
    if (n.head === 'group') continue;
    const b = selectionItemBox(n);
    if (!b || !Number.isFinite(b.minX)) continue;
    if (!best || b.minX < best.box.minX || (b.minX === best.box.minX && b.minY < best.box.minY)) best = { box: b, n };
  }
  return best ? kicadPosition(best.n) : undefined;
}

/** 新的空板（Save Board as Design Block 寫出的格式以板子為準，這裡只給沒有板子時用）。 */
export const emptyBlockRoot = (): SList => list('kicad_pcb', list('version', 20260206), list('generator', 'pcbnew'), list('generator_version', '10.0'));

// ── Apply Design Block Layout ─────────────────────────────────────────

/** 套用失敗的原因（報告對話框的「• 群組: 原因」，rec-pcb44 apply：`Component count mismatch`）。 */
export const APPLY_COUNT_MISMATCH = 'Component count mismatch';

const BLOCK_TRACKS = new Set(['segment', 'arc', 'via']);

/**
 * Apply Design Block Layout（rec-pcb44 apply、rec-pcb45 apply1～4）：把連結的區塊的擺放套到板上的群組。
 * - 群組直接的封裝成員（子群組裡的不算）和區塊裡的封裝數量不同時不套用，回傳 `Component count mismatch`
 *   （rec-pcb44：blk2 群組的 P1 在子群組 blk1 裡）。封裝以參考編號配對（推定：範例的封裝沒有 path），配不上也算數量不符（推定）。
 * - 基準是區塊裡第一個封裝（存檔順序；rec-pcb45 apply4：P1 不動，P2 跟著 P1 移到 (104, 101)）：區塊的物件先平移讓基準封裝落在
 *   群組裡對應封裝的位置，再以它為中心轉兩者角度的差（apply1：P1 轉 90°，微孔 (107, 95) 的相對位置 (12, −11) 轉成 (−11, −12)）。
 *   兩者在不同面時沒有量（推定：只把封裝翻到對應的面，走線不鏡像）。
 * - 群組的封裝：位置、角度照區塊（基準封裝的位置不變），欄位的位置、層、角度與顯示照區塊、文字與 uuid 不變，焊盤的角度也照區塊
 *   （apply1：讀檔時焊盤與欄位角度和封裝不一致的 P1，套用後一致）。
 * - 走線與過孔：群組套用前的外框（成員的外框聯集）裡的走線（兩端都在內）與過孔（中心在內）全部刪掉——不論在不在群組裡
 *   （apply3：外框裡原板的盲孔、微孔與 In1.Cu 走線也刪了；apply4：(100, 95) 的過孔與走線也刪了），再放區塊的走線與過孔的新複本，
 *   加進群組；網路照焊盤對應（同 Repeat Layout）。
 * - 其他物件（板面圖形、文字、覆銅區）：群組裡的換成區塊裡的新複本（推定，區塊裡沒有這類物件）。
 * 回傳失敗的原因；成功時回傳 undefined（KiCad 成功時不開對話框）。
 */
export function applyBlockLayout(root: SList, g: SList, blockRoot: SList, ctx: EditCtx, ops: McOps): string | undefined {
  const idx = groupIndex(root);
  const members = groupMembers(g)
    .map((u) => idx.byUuid.get(u))
    .filter((n): n is SList => !!n);
  const tFps = members.filter((n) => n.head === 'footprint');
  const bItems = blockContents(blockRoot);
  const bFps = bItems.filter((n) => n.head === 'footprint');
  if (!bFps.length || tFps.length !== bFps.length) return APPLY_COUNT_MISMATCH;
  const pairs = new Map<SList, SList>();
  const used = new Set<SList>();
  for (const b of bFps) {
    const t = tFps.find((f) => !used.has(f) && refOf(f) === refOf(b));
    if (!t) return APPLY_COUNT_MISMATCH;
    pairs.set(b, t);
    used.add(t);
  }
  const a = footprintPlacement(bFps[0]!);
  const to = footprintPlacement(pairs.get(bFps[0]!)!);
  const rot = ((((to.deg - a.deg) % 360) + 540) % 360) - 180;
  const place = (n: SList): void => {
    transformItem(n, { k: 'move', d: { x: to.at.x - a.at.x, y: to.at.y - a.at.y } }, ctx);
    if (rot) transformItem(n, { k: 'rotate', c: to.at, deg: rot, rigid: true }, ctx);
  };
  // 套用前的群組外框
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const m of members) {
    const b = selectionItemBox(m);
    if (!b) continue;
    box.minX = Math.min(box.minX, b.minX);
    box.minY = Math.min(box.minY, b.minY);
    box.maxX = Math.max(box.maxX, b.maxX);
    box.maxY = Math.max(box.maxY, b.maxY);
  }
  const area: Pt[] = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ];
  // 封裝
  for (const [bf, tf] of pairs) {
    const nf = bf.clone();
    place(nf);
    const p = footprintPlacement(nf);
    ops.edit(tf, () => {
      placeItemAt(tf, { ...p, back: p.back !== a.back ? !to.back : to.back }, ctx);
      const props = new Map(nf.children('property').map((x) => [x.argText(0) ?? '', x] as const));
      for (const tp of tf.children('property')) {
        const bp = props.get(tp.argText(0) ?? '');
        if (!bp) continue;
        const fresh = bp.clone();
        fresh.items[2] = tp.items[2]!;
        const fu = fresh.child('uuid');
        const tu = tp.child('uuid');
        if (fu && tu) fresh.items[fresh.items.indexOf(fu)] = tu;
        else if (fu) fresh.items.splice(fresh.items.indexOf(fu), 1);
        tp.items.splice(0, tp.items.length, ...fresh.items);
      }
      const bPads = nf.children('pad');
      tf.children('pad').forEach((tp, i) => {
        const bp = bPads[i];
        const bat = bp?.child('at');
        const tat = tp.child('at');
        if (bp && bat && tat && bp.argText(0) === tp.argText(0)) tp.items[tp.items.indexOf(tat)] = bat.clone();
      });
      normalizeAfterEdit(tf);
    });
  }
  // 走線、過孔與其他物件
  const nets = netMap(root, pairs);
  const gone = new Set<SList>();
  for (const n of root.lists()) if (BLOCK_TRACKS.has(n.head) && trackInside(n, area)) gone.add(n);
  for (const m of members) if (m.head !== 'footprint' && m.head !== 'group' && !BLOCK_TRACKS.has(m.head)) gone.add(m);
  const created: SList[] = [];
  for (const n of bItems) {
    if (n.head === 'footprint' || n.head === 'group') continue;
    const c = cloneWithNewUuids(n);
    place(c);
    if (BLOCK_TRACKS.has(n.head)) {
      const net = netOf(blockRoot, n);
      const t = nets.get(net);
      if (t !== undefined && t !== net) setTrackNet(root, c, t);
    }
    created.push(c);
  }
  const goneIds = new Set([...gone].map(uuidOf));
  // 從其他群組拿掉被刪的物件（推定：外框裡別的群組的走線也照刪）
  for (const og of idx.groups) {
    const ms = groupMembers(og);
    if (og !== g && ms.some((u) => goneIds.has(u))) ops.edit(og, () => setGroupMembers(og, ms.filter((u) => !goneIds.has(u))));
  }
  for (const n of gone) ops.remove(n);
  for (const c of created) ops.insert(c);
  ops.edit(g, () => setGroupMembers(g, [...groupMembers(g).filter((u) => !goneIds.has(u)), ...created.map(uuidOf)]));
  return undefined;
}
