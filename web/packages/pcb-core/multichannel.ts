// PCB 的多通道（15-H3）：Tools › Multi-Channel 的 Generate Placement Rule Areas 與 Repeat Layout。
// 規則取自 KiCad 10.0.8 的錄製（scripts/kicad10-ui/dialogs/rec-pcb34／35／36.sh，multichannel_mixer-unrouted 範例板），
// 每條的來源寫在函式說明；沒有量到的寫「推定」。
import { SList, list, newUuid, pointInPolygon, sym, yesNo } from '@webos/eda-core';
import { nm, type Pt } from './kicad-num';
import { normalizeAfterEdit, polyPoints, transformItem, type EditCtx } from './board-edit';
import { cloneWithNewUuids, footprintBox, footprintPlacement, isItemLocked, placeItemAt, refOf, type NmBox } from './placement';
import { groupIndex, groupMembers, groupName, makeGroup, setGroupMembers } from './groups';
import { setTrackNet } from './net-propagate';

const uuidOf = (n: SList): string => n.text('uuid') ?? n.text('tstamp') ?? '';

// ── 放置來源 ──────────────────────────────────────────────────────────

/** 規則區的放置來源：工作表（`/CH1/`）、元件類別或群組名稱。 */
export type McSourceKind = 'sheet' | 'class' | 'group';
export interface McSource {
  kind: McSourceKind;
  name: string;
}

/** 規則區 `(placement …)` 裡各種來源的欄位名稱（sheetname 是 rec-pcb35 的存檔；另外兩個見 rec-pcb36 rpcc／rpgrp）。 */
export const PLACEMENT_KEY: Record<McSourceKind, string> = { sheet: 'sheetname', class: 'component_class', group: 'group' };

/** 規則區的放置來源；沒有啟用 placement 或不是規則區時回傳 undefined。 */
export function areaSource(z: SList): McSource | undefined {
  if (z.head !== 'zone' || !z.child('keepout')) return undefined;
  const pl = z.child('placement');
  if (pl?.child('enabled')?.argText(0) !== 'yes') return undefined;
  for (const kind of ['sheet', 'class', 'group'] as const) {
    const v = pl.text(PLACEMENT_KEY[kind]);
    if (v) return { kind, name: v };
  }
  return undefined;
}

/** 啟用了 placement 的規則區（檔案順序）。 */
export function placementAreas(root: SList): SList[] {
  return root.children('zone').filter((z) => !!areaSource(z));
}

export const areaName = (z: SList): string => z.text('name') ?? '';

/** 封裝所屬的工作表路徑（`(sheetname "/CH1/")`）。 */
export const fpSheet = (fp: SList): string => fp.text('sheetname') ?? '';

/** 封裝的元件類別（`(component_classes (class "A") …)`，推定：範例板沒有）。 */
export function fpClasses(fp: SList): string[] {
  const cc = fp.child('component_classes');
  return cc ? cc.children('class').map((c) => c.argText(0) ?? '').filter((s) => s) : [];
}

/**
 * Generate 對話框 Sheets 頁的列：板上封裝出現過的工作表路徑與檔名，依路徑排序（rec-pcb35 gentabs-sheets：/、/CH1/…/CH4/，
 * Sheet Name 欄是 multichannel_mixer.kicad_sch、channel_strip.kicad_sch）。
 */
export function mcSheets(root: SList): { path: string; file: string }[] {
  const m = new Map<string, string>();
  for (const fp of root.children('footprint')) {
    const p = fpSheet(fp);
    if (p && !m.has(p)) m.set(p, fp.text('sheetfile') ?? '');
  }
  return [...m].map(([path, file]) => ({ path, file })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Component Classes 頁的列（排序，推定）。 */
export function mcClasses(root: SList): string[] {
  return [...new Set(root.children('footprint').flatMap(fpClasses))].sort();
}

/** Groups 頁的列：有名稱的群組（rec-pcb35 gentabs-groups：範例板的四個群組都沒有名稱，清單是空的）。 */
export function mcGroups(root: SList): string[] {
  return [...new Set(root.children('group').map(groupName).filter((s) => s))].sort();
}

/** 來源的封裝（檔案順序）。群組：成員裡的封裝（巢狀的也算，推定）。 */
export function sourceFootprints(root: SList, src: McSource): SList[] {
  const fps = root.children('footprint');
  if (src.kind === 'sheet') return fps.filter((fp) => fpSheet(fp) === src.name);
  if (src.kind === 'class') return fps.filter((fp) => fpClasses(fp).includes(src.name));
  const idx = groupIndex(root);
  const g = idx.groups.find((x) => groupName(x) === src.name);
  if (!g) return [];
  const out = new Set<string>();
  const walk = (x: SList, seen: Set<SList>): void => {
    if (seen.has(x)) return;
    seen.add(x);
    for (const u of groupMembers(x)) {
      const n = idx.byUuid.get(u);
      if (n?.head === 'footprint') out.add(u);
      else if (n?.head === 'group') walk(n, seen);
    }
  };
  walk(g, new Set());
  return fps.filter((fp) => out.has(uuidOf(fp)));
}

// ── Generate Placement Rule Areas ─────────────────────────────────────

/** 產生的規則區比封裝外框大的距離（rec-pcb35 genall：四個通道的矩形都是封裝 footprintBox 的聯集外擴 0.2 mm）。 */
export const RULE_AREA_MARGIN = nm(0.2);

/**
 * 產生的規則區外框：來源封裝的 footprintBox（圖形與焊盤，不含文字）聯集外擴 0.2 mm 的矩形，從左上角順時針
 * （rec-pcb35 genall：/CH1/ 是 (134.56 45.21) (155.24 45.21) (155.24 152.825) (134.56 152.825)）。
 */
export function generatedAreaOutline(fps: readonly SList[]): Pt[] {
  const b: NmBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const fp of fps) {
    const f = footprintBox(fp);
    b.minX = Math.min(b.minX, f.minX);
    b.minY = Math.min(b.minY, f.minY);
    b.maxX = Math.max(b.maxX, f.maxX);
    b.maxY = Math.max(b.maxY, f.maxY);
  }
  const m = RULE_AREA_MARGIN;
  return [
    { x: b.minX - m, y: b.minY - m },
    { x: b.maxX + m, y: b.minY - m },
    { x: b.maxX + m, y: b.maxY + m },
    { x: b.minX - m, y: b.maxY + m },
  ];
}

const mmNum = (v: number): number => Math.round(v) / 1e6;

/**
 * 產生的規則區（rec-pcb35 genall 的存檔）：名稱 `auto-placement-area-<來源>`、F.Cu 與 B.Cu、外框只畫邊（hatch none 0.5）、
 * 全部允許的 keepout、`(placement (enabled yes) (sheetname …))`。層用 F.Cu、B.Cu 是兩層板上量的，多層板推定相同。
 */
export function ruleAreaNode(src: McSource, pts: readonly Pt[]): SList {
  const allowed = (k: string): SList => list(k, sym('allowed'));
  return list(
    'zone',
    list('layers', 'F.Cu', 'B.Cu'),
    list('uuid', newUuid()),
    list('name', `auto-placement-area-${src.name}`),
    list('hatch', sym('none'), 0.5),
    list('connect_pads', list('clearance', 0)),
    list('min_thickness', 0.25),
    list('keepout', allowed('tracks'), allowed('vias'), allowed('pads'), allowed('copperpour'), allowed('footprints')),
    list('placement', list('enabled', yesNo(true)), list(PLACEMENT_KEY[src.kind], src.name)),
    list('fill', list('thermal_gap', 0.5), list('thermal_bridge_width', 0.5), list('island_removal_mode', 0)),
    list('polygon', list('pts', ...pts.map((p) => list('xy', mmNum(p.x), mmNum(p.y))))),
  );
}

/** 一步復原裡的改動（呼叫端接到編輯器的 insert／remove／edit；測試直接改樹）。 */
export interface McOps {
  insert(n: SList): void;
  remove(n: SList): void;
  edit(n: SList, fn: () => void): void;
}

export interface GenerateOptions {
  /** Replace existing placement rule areas */
  replace: boolean;
  /** Group footprints with their placement rule areas */
  group: boolean;
}

const sameSource = (a: McSource | undefined, b: McSource): boolean => !!a && a.kind === b.kind && a.name === b.name;

/**
 * Generate Placement Rule Areas（rec-pcb35）：
 * - 每個勾選的來源產生一個規則區（generatedAreaOutline、ruleAreaNode）；沒有封裝的來源略過（推定）。
 * - 已有同來源的規則區時：沒勾 Replace 就不動（gench1：存檔與原檔相同）；勾了就刪掉舊的、加新的，舊的也從所在群組拿掉
 *   （genall：四個群組各剩 26 個封裝）。
 * - 勾 Group：來源的封裝從原本的群組拿掉，和新的規則區組成新群組（gengrp：CH1 原本的群組只剩舊規則區、被刪掉的也從群組拿掉後
 *   沒有成員，整個不見，新群組 27 個成員）。剩不到兩個成員的群組刪除（同 Remove Items，推定）。
 * 回傳新的規則區。
 */
export function generateRuleAreas(root: SList, sources: readonly McSource[], opt: GenerateOptions, ops: McOps): SList[] {
  const made: SList[] = [];
  for (const src of sources) {
    const fps = sourceFootprints(root, src);
    if (!fps.length) continue;
    const old = root.children('zone').filter((z) => sameSource(areaSource(z), src));
    if (old.length && !opt.replace) continue;
    const area = ruleAreaNode(src, generatedAreaOutline(fps));
    const out = new Set(old.map(uuidOf));
    if (opt.group) for (const fp of fps) out.add(uuidOf(fp));
    detachMembers(root, out, ops);
    for (const z of old) ops.remove(z);
    ops.insert(area);
    if (opt.group) ops.insert(makeGroup([...fps.map(uuidOf), uuidOf(area)]));
    made.push(area);
  }
  return made;
}

/** 把 uuid 從所在的群組拿掉；剩不到兩個成員的群組刪除，再從它的上層拿掉（groups.ts detachPlan 的規則）。 */
function detachMembers(root: SList, out: Set<string>, ops: McOps): void {
  const gone = new Set(out);
  let changed = true;
  const groups = root.children('group');
  const left = new Map<SList, string[]>();
  while (changed) {
    changed = false;
    for (const g of groups) {
      if (gone.has(uuidOf(g))) continue;
      const all = left.get(g) ?? groupMembers(g);
      const keep = all.filter((u) => !gone.has(u));
      if (keep.length === all.length) continue;
      changed = true;
      if (keep.length < 2) {
        gone.add(uuidOf(g));
        left.delete(g);
        ops.remove(g);
      } else left.set(g, keep);
    }
  }
  for (const [g, keep] of left) ops.edit(g, () => setGroupMembers(g, keep));
}

// ── Repeat Layout ─────────────────────────────────────────────────────

export interface RepeatOptions {
  /** Anchor footprint（參考區的參考編號；空字串是不用錨點） */
  anchor: string;
  copyPlacement: boolean;
  copyRouting: boolean;
  /** Restrict to routing connected within the area */
  connectedOnly: boolean;
  copyOther: boolean;
  /** Group items with their target rule areas */
  groupItems: boolean;
  includeLocked: boolean;
}

export const REPEAT_DEFAULTS: RepeatOptions = {
  anchor: '',
  copyPlacement: true,
  copyRouting: true,
  connectedOnly: false,
  copyOther: true,
  groupItems: false,
  includeLocked: true,
};

/** 符號在階層裡的身分：封裝 path 的最後一段（rec-pcb35：RV2 /8b94…/1d0c… 與 RV6 /28f1…/1d0c… 對應）。 */
const symbolKey = (fp: SList): string => (fp.text('path') ?? '').split('/').pop() ?? '';

/** 參考區與目標區的封裝配對（以 path 的最後一段，推定：元件類別與群組來源也用同樣的方式）。 */
export function matchFootprints(refFps: readonly SList[], targetFps: readonly SList[]): Map<SList, SList> {
  const byKey = new Map<string, SList>();
  for (const fp of targetFps) {
    const k = symbolKey(fp);
    if (k && !byKey.has(k)) byKey.set(k, fp);
  }
  const out = new Map<SList, SList>();
  for (const fp of refFps) {
    const t = byKey.get(symbolKey(fp));
    if (t) out.set(fp, t);
  }
  return out;
}

const boxCenter = (pts: readonly Pt[]): Pt => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: Math.round((minX + maxX) / 2), y: Math.round((minY + maxY) / 2) };
};

const areaOutline = (z: SList): Pt[] => polyPoints(z.child('polygon') ?? new SList());

/**
 * 參考區到目標區的位移（nm）。沒有錨點：兩個規則區外框（bounding box）中心的差（rec-pcb35 rep、rec-pcb36 repick：CH2 的規則區
 * 原本是 30.74…133.14 的不規則形，位移 −62.96 正好是外框中心 81.94 − 144.9）。有錨點：見 anchorOffset。
 */
export function repeatOffset(refArea: SList, target: SList): Pt {
  const a = boxCenter(areaOutline(refArea));
  const b = boxCenter(areaOutline(target));
  return { x: b.x - a.x, y: b.y - a.y };
}

/** 有錨點封裝時的位移：目標區對應封裝的位置 − 錨點的位置（推定，見 rec-pcb36 repanchor）。 */
export function anchorOffset(anchor: SList, match: SList): Pt {
  const a = footprintPlacement(anchor).at;
  const b = footprintPlacement(match).at;
  return { x: b.x - a.x, y: b.y - a.y };
}

const inside = (p: Pt, poly: readonly Pt[]): boolean => pointInPolygon(p, poly);

/** 走線兩端（弧形含中點）都在多邊形內；過孔是中心在內（rec-pcb36 repick：135 條被換掉的走線兩端都在同一個目標區內，跨區的保留）。 */
export function trackInside(n: SList, poly: readonly Pt[]): boolean {
  if (n.head === 'via') {
    const at = n.child('at');
    return !!at && inside({ x: nm(at.argNum(0)), y: nm(at.argNum(1)) }, poly);
  }
  const ends = ['start', 'mid', 'end'].map((k) => n.child(k)).filter((x): x is SList => !!x);
  return ends.length >= 2 && ends.every((e) => inside({ x: nm(e.argNum(0)), y: nm(e.argNum(1)) }, poly));
}

const TRACKS = new Set(['segment', 'arc', 'via']);
const OTHER = new Set(['gr_line', 'gr_rect', 'gr_circle', 'gr_arc', 'gr_poly', 'gr_curve', 'gr_text', 'gr_text_box', 'dimension', 'barcode']);

/** 板面圖形與文字的所有座標都在多邊形內（推定：範例板的規則區裡沒有圖形）。 */
function otherInside(n: SList, poly: readonly Pt[]): boolean {
  const pts: Pt[] = [];
  const walk = (x: SList): void => {
    for (const c of x.lists()) {
      if (['start', 'mid', 'end', 'center', 'at', 'xy'].includes(c.head) && typeof c.arg(0) === 'number') pts.push({ x: nm(c.argNum(0)), y: nm(c.argNum(1)) });
      else if (c.head === 'pts') pts.push(...polyPoints(x));
      else if (c.head !== 'effects' && c.head !== 'stroke' && c.head !== 'fill') walk(c);
    }
  };
  walk(n);
  return pts.length > 0 && pts.every((p) => inside(p, poly));
}

/** 網路名稱（新格式 `(net "名稱")`、舊格式 `(net 3 "名稱")` 或 `(net 3)`）。 */
export function netOf(root: SList, n: SList): string {
  const c = n.child('net');
  if (!c) return '';
  const a = c.arg(0);
  if (typeof a === 'number') return c.argText(1) ?? root.children('net').find((x) => x.argNum(0) === a)?.argText(1) ?? '';
  return c.argText(0) ?? '';
}

/** 參考封裝焊盤的網路 → 目標封裝同編號焊盤的網路（第一次出現的為準）。 */
export function netMap(root: SList, pairs: Map<SList, SList>): Map<string, string> {
  const m = new Map<string, string>();
  for (const [r, t] of pairs) {
    const tp = new Map<string, string>();
    for (const p of t.children('pad')) tp.set(p.argText(0) ?? '', netOf(root, p));
    for (const p of r.children('pad')) {
      const a = netOf(root, p);
      const b = tp.get(p.argText(0) ?? '');
      if (a && b !== undefined && !m.has(a)) m.set(a, b);
    }
  }
  return m;
}

/** 目標封裝的欄位照參考封裝的位置、層、角度與顯示設定（文字內容不變；rec-pcb36 repick：R14 的參考編號 (-32.1 13.55) 複製到 R25／R36／R47）。 */
function copyFields(ref: SList, target: SList): void {
  const props = new Map(target.children('property').map((p) => [p.argText(0) ?? '', p] as const));
  for (const rp of ref.children('property')) {
    const tp = props.get(rp.argText(0) ?? '');
    if (!tp) continue;
    const value = tp.items[2];
    const uuid = tp.child('uuid');
    const fresh = rp.clone();
    fresh.items[2] = value!;
    const fu = fresh.child('uuid');
    if (fu && uuid) fresh.items[fresh.items.indexOf(fu)] = uuid;
    else if (fu) fresh.items.splice(fresh.items.indexOf(fu), 1);
    tp.items.splice(0, tp.items.length, ...fresh.items);
  }
}

export interface RepeatResult {
  /** 每個目標區：移動的封裝、刪除與新增的物件 */
  moved: number;
  removed: number;
  added: number;
}

/**
 * Repeat Layout（rec-pcb35 rep、rec-pcb36）：把參考規則區的擺放複製到每個目標規則區。
 * - 位移：repeatOffset（或錨點 anchorOffset）；目標規則區的外框換成參考區外框平移後的複本（CH2 的不規則形變成和 CH1 一樣）。
 * - Copy footprint placement：配對的目標封裝放到參考封裝的位置＋位移（角度、面相同），欄位照參考封裝（copyFields）。
 *   不勾 Include locked items 時鎖定的目標封裝不動（推定）。
 * - Copy routing：刪掉兩端都在目標區內的走線與在區內的過孔，複製參考區內的走線與過孔（新 uuid），網路照焊盤對應換成目標通道的
 *   （repick：+12V、GND、vbias 是共用網路，照抄）。Restrict…：只複製網路出現在參考封裝焊盤上的（推定）。
 * - Copy other items：板面圖形與文字照同樣的方式刪掉／複製（推定，範例板沒有）。
 * - Group items…：每個目標區的規則區、封裝與複製出來的物件組成新群組（repgrp：26 個封裝＋規則區＋3 條走線＋5 個過孔）。
 *   沒勾時群組不動。刻意的差異：rec-pcb35 rep（目標區原本各自在群組裡、參考區在進入的群組裡選取）KiCad 把目標區的群組換成新
 *   uuid（成員不變），複製出來的走線與過孔、連同新群組都加進進入的群組；這裡不跟。
 */
export function repeatLayout(root: SList, refArea: SList, targets: readonly SList[], opt: RepeatOptions, ctx: EditCtx, ops: McOps): RepeatResult {
  const res: RepeatResult = { moved: 0, removed: 0, added: 0 };
  const refSrc = areaSource(refArea);
  if (!refSrc) return res;
  const refFps = sourceFootprints(root, refSrc);
  const refPoly = areaOutline(refArea);
  const refTracks = root.lists().filter((n) => TRACKS.has(n.head) && trackInside(n, refPoly));
  const refOther = root.lists().filter((n) => OTHER.has(n.head) && otherInside(n, refPoly));
  const anchor = opt.anchor ? refFps.find((fp) => refOf(fp) === opt.anchor) : undefined;
  // 目標區重疊時（rec-pcb36 repick：CH2 原本的外框蓋住 CH4）同一個物件只刪一次
  const gone = new Set<SList>();
  for (const target of targets) {
    const src = areaSource(target);
    if (!src || target === refArea) continue;
    const tFps = sourceFootprints(root, src);
    const pairs = matchFootprints(refFps, tFps);
    const am = anchor ? pairs.get(anchor) : undefined;
    const d = anchor && am ? anchorOffset(anchor, am) : repeatOffset(refArea, target);
    const tPoly = areaOutline(target);
    const created: SList[] = [];
    // 目標規則區的外框
    ops.edit(target, () => {
      const poly = target.child('polygon');
      const fresh = list('polygon', list('pts', ...refPoly.map((p) => list('xy', mmNum(p.x + d.x), mmNum(p.y + d.y)))));
      if (poly) target.items[target.items.indexOf(poly)] = fresh;
      else target.push(fresh);
    });
    if (opt.copyPlacement) {
      for (const [r, t] of pairs) {
        if (!opt.includeLocked && (isItemLocked(t) || isItemLocked(r))) continue;
        const to = footprintPlacement(r);
        ops.edit(t, () => {
          placeItemAt(t, { ...to, at: { x: to.at.x + d.x, y: to.at.y + d.y } }, ctx);
          copyFields(r, t);
          normalizeAfterEdit(t);
        });
        res.moved++;
      }
    }
    const copyKinds = (kinds: Set<string>, refs: SList[], within: (n: SList, poly: readonly Pt[]) => boolean, nets?: Map<string, string>, keepNet?: Set<string>): void => {
      for (const n of root.lists().filter((x) => kinds.has(x.head) && !gone.has(x) && !created.includes(x) && within(x, tPoly))) {
        if (!opt.includeLocked && isItemLocked(n)) continue;
        gone.add(n);
        ops.remove(n);
        res.removed++;
      }
      for (const n of refs) {
        if (!opt.includeLocked && isItemLocked(n)) continue;
        if (keepNet && !keepNet.has(netOf(root, n))) continue;
        const c = cloneWithNewUuids(n);
        transformItem(c, { k: 'move', d }, ctx);
        if (nets) {
          const net = netOf(root, n);
          const to = nets.get(net);
          if (to !== undefined && to !== net) setTrackNet(root, c, to);
        }
        ops.insert(c);
        created.push(c);
        res.added++;
      }
    };
    if (opt.copyRouting) {
      const nets = netMap(root, pairs);
      const keep = opt.connectedOnly ? new Set(refFps.flatMap((fp) => fp.children('pad').map((p) => netOf(root, p)).filter((s) => s))) : undefined;
      copyKinds(TRACKS, refTracks, trackInside, nets, keep);
    }
    if (opt.copyOther) copyKinds(OTHER, refOther, otherInside);
    regroup(root, target, tFps, created, opt.groupItems, ops);
  }
  return res;
}

/** Group items…：目標區的規則區、封裝與複製出來的物件從原本的群組拿掉，組成新群組。 */
function regroup(root: SList, target: SList, fps: readonly SList[], created: readonly SList[], groupItems: boolean, ops: McOps): void {
  if (!groupItems) return;
  const members = [uuidOf(target), ...fps.map(uuidOf), ...created.map(uuidOf)];
  detachMembers(root, new Set(members), ops);
  ops.insert(makeGroup(members));
}
