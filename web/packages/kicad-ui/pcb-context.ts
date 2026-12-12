// PCB 編輯器的右鍵（情境）選單：kicad10/pcbnew-context-*.md 是 record.sh 在 KiCad 10.0.8 中對 closeup 示範板
// （scripts/kicad10-ui/dialogs/pcbdemo.py）的各種物件按右鍵時記錄的選單（rec-pcb26、rec-pcb27、rec-pcb28；群組 rec-pcb29、rec-pcb30）。
// 項目 → 動作名稱的對照只列能確定的；測試確認每個路徑都在某個記錄的選單中、每個動作都在動作清單中、
// 選單上顯示的鍵等於動作的預設鍵。
import footprintPairMd from './kicad10/pcbnew-context-footprint-pair.md?raw';
import footprintMd from './kicad10/pcbnew-context-footprint.md?raw';
import footprintsMd from './kicad10/pcbnew-context-footprints.md?raw';
import groupEnteredMd from './kicad10/pcbnew-context-group-entered.md?raw';
import groupFootprintMd from './kicad10/pcbnew-context-group-footprint.md?raw';
import groupMemberMd from './kicad10/pcbnew-context-group-member.md?raw';
import groupPadMd from './kicad10/pcbnew-context-group-pad.md?raw';
import groupLinkedMd from './kicad10/pcbnew-context-group-linked.md?raw';
import groupMd from './kicad10/pcbnew-context-group.md?raw';
import noneMd from './kicad10/pcbnew-context-none.md?raw';
import padFootprintMd from './kicad10/pcbnew-context-pad-footprint.md?raw';
import padMd from './kicad10/pcbnew-context-pad.md?raw';
import routerDiffMd from './kicad10/pcbnew-context-router-diffpair.md?raw';
import routerIdleMd from './kicad10/pcbnew-context-router-idle.md?raw';
import routerMd from './kicad10/pcbnew-context-router.md?raw';
import routerNetMd from './kicad10/pcbnew-context-router-net.md?raw';
import shapeMd from './kicad10/pcbnew-context-shape.md?raw';
import textMd from './kicad10/pcbnew-context-text.md?raw';
import trackMd from './kicad10/pcbnew-context-track.md?raw';
import tunerMd from './kicad10/pcbnew-context-tuner.md?raw';
import tuningMd from './kicad10/pcbnew-context-tuning.md?raw';
import tracksMd from './kicad10/pcbnew-context-tracks.md?raw';
import viaMd from './kicad10/pcbnew-context-via.md?raw';
import zoneMd from './kicad10/pcbnew-context-zone.md?raw';
import { registerMenuLabels } from './labels';
import { normLabel, parseMenuMarkdown, type MenuEntry } from './menu-data';
import { intersectMenus, tidySeparators } from './sch-context';

/**
 * 有記錄的選取內容。`footprint-pair`（兩個）、`footprints`（三個）、`tracks`（兩條）是同種物件多選（多了 Move Individually、
 * Swap、Align/Distribute…；兩個時有 Clearance Resolution、三個以上才有 Distribute）；`pad-footprint` 是焊盤與另一個封裝混選；
 * `track` 也是弧形走線的選單（rec-pcb28 arc 與直線相同）；`shape` 是板面圖形（記錄的是板框矩形）；`none` 是在空白處按右鍵。
 */
export type PcbContextKind =
  | 'none'
  | 'footprint'
  | 'footprint-pair'
  | 'footprints'
  | 'pad'
  | 'pad-footprint'
  | 'track'
  | 'tracks'
  | 'via'
  | 'text'
  | 'group'
  | 'group-linked'
  | 'group-footprint'
  | 'group-member'
  | 'group-entered'
  | 'group-pad'
  | 'zone'
  | 'shape'
  /** 選到 tuning pattern（16-K，rec-pcb75 selctx）：Grouping 的 Ungroup Items 可用、多了 Update All Tuning Patterns。 */
  | 'tuning';

export const PCB_CONTEXT_MENUS: Readonly<Record<PcbContextKind, MenuEntry[]>> = {
  none: parseMenuMarkdown(noneMd),
  footprint: parseMenuMarkdown(footprintMd),
  'footprint-pair': parseMenuMarkdown(footprintPairMd),
  footprints: parseMenuMarkdown(footprintsMd),
  pad: parseMenuMarkdown(padMd),
  'pad-footprint': parseMenuMarkdown(padFootprintMd),
  track: parseMenuMarkdown(trackMd),
  tracks: parseMenuMarkdown(tracksMd),
  via: parseMenuMarkdown(viaMd),
  text: parseMenuMarkdown(textMd),
  group: parseMenuMarkdown(groupMd),
  'group-linked': parseMenuMarkdown(groupLinkedMd),
  'group-footprint': parseMenuMarkdown(groupFootprintMd),
  'group-member': parseMenuMarkdown(groupMemberMd),
  'group-entered': parseMenuMarkdown(groupEnteredMd),
  'group-pad': parseMenuMarkdown(groupPadMd),
  zone: parseMenuMarkdown(zoneMd),
  shape: parseMenuMarkdown(shapeMd),
  tuning: parseMenuMarkdown(tuningMd),
};

/** Tune Length of a Single Track 工具的右鍵選單（16-K，rec-pcb73 tctx-idle、tctx：待命與拉蛇形中相同）。 */
export const PCB_TUNER_MENU: MenuEntry[] = parseMenuMarkdown(tunerMd);

/**
 * Route Single Track 工具的右鍵選單（rec-pcb62，16-D）：`routing` 是佈線中（ctxr），`idle` 是工具待命、還沒開始（ctxi，
 * 多了 Route Single Track、Route Differential Pair、Break Track、Drag 45 Degree Mode、Drag Free Angle）。KiCad 兩種狀態下
 * Finish、Undo Last Segment…都不停用。Select Track/Via Width 子選單的內容隨專案的預定義尺寸產生（App 以 DynamicItem 提供）。
 * `routingNet` 是佈線的線有網路時（rec-pcb63 selm，16-E）：多了 Clear Net Highlighting、Route From Other End、Attempt Finish。
 * `diffPair` 是差分對佈線中（rec-pcb71 dctx，16-J）：再多了 Select Differential Pair Dimensions。
 */
export const PCB_ROUTER_MENUS: Readonly<Record<'routing' | 'routingNet' | 'diffPair' | 'idle', MenuEntry[]>> = {
  routing: parseMenuMarkdown(routerMd),
  routingNet: parseMenuMarkdown(routerNetMd),
  diffPair: parseMenuMarkdown(routerDiffMd),
  idle: parseMenuMarkdown(routerIdleMd),
};

/** 子選單的內容隨狀態產生：App 以 DynamicItem 提供（Locking 的 Lock／Unlock 也依選取的狀態換）。 */
export const PCB_CONTEXT_DYNAMIC = ['Zoom', 'Grid', 'Attributes', 'Locking/Lock', 'Locking/Unlock'] as const;

export const PCB_CONTEXT_ACTIONS: Readonly<Record<string, string>> = {
  'Select/Filter Selected Items': 'pcbnew.InteractiveSelection.FilterSelection',
  'Select/Select/Expand Connection': 'pcbnew.InteractiveSelection.SelectConnection',
  'Select/Select All Tracks in Net': 'pcbnew.InteractiveSelection.SelectNet',
  'Select/Items in Same Hierarchical Sheet': 'pcbnew.InteractiveSelection.SelectSameSheet',
  'Select/Select on Schematic': 'pcbnew.InteractiveSelection.SelectOnSchematic',
  'Select/Select All Unconnected Footprints': 'pcbnew.InteractiveSelection.SelectUnconnected',
  'Select/Grab Nearest Unconnected Footprints': 'pcbnew.InteractiveSelection.GrabUnconnected',
  Move: 'pcbnew.InteractiveMove.move',
  'Move with Reference': 'pcbnew.InteractiveMove.moveWithReference',
  'Move Individually': 'pcbnew.InteractiveMove.moveIndividually',
  'Route Selected': 'pcbnew.InteractiveRouter.RouteSelected',
  'Route Selected From Other End': 'pcbnew.InteractiveRouter.RouteSelectedFromEnd',
  'Unroute Selected': 'pcbnew.InteractiveSelection.unrouteSelected',
  'Unroute Segment': 'pcbnew.InteractiveSelection.unrouteSegment',
  'Attempt Finish Selected (Autoroute)': 'pcbnew.InteractiveRouter.Autoroute',
  'Break Track': 'pcbnew.InteractiveRouter.BreakTrack',
  'Drag 45 Degree Mode': 'pcbnew.InteractiveRouter.Drag45Degree',
  'Drag Free Angle': 'pcbnew.InteractiveRouter.DragFreeAngle',
  'Fillet Tracks': 'pcbnew.InteractiveEdit.filletTracks',
  'Rotate Counterclockwise': 'pcbnew.InteractiveEdit.rotateCcw',
  'Rotate Clockwise': 'pcbnew.InteractiveEdit.rotateCw',
  'Change Side / Flip': 'pcbnew.InteractiveEdit.flip',
  'Mirror Horizontally': 'pcbnew.InteractiveEdit.mirrorHoriontally',
  'Mirror Vertically': 'pcbnew.InteractiveEdit.mirrorVertically',
  Swap: 'pcbnew.InteractiveEdit.swap',
  'Pack and Move Footprints': 'pcbnew.InteractiveEdit.packAndMoveFootprints',
  Properties: 'pcbnew.InteractiveEdit.properties',
  'Assign Netclass': 'pcbnew.EditorControl.assignNetclass',
  'Clearance Resolution': 'pcbnew.InspectionTool.InspectClearance',
  'Open in Footprint Editor': 'pcbnew.EditorControl.EditFpInFpEditor',
  'Update Footprint': 'pcbnew.GlobalEdit.updateFootprint',
  'Change Footprint': 'pcbnew.GlobalEdit.changeFootprint',
  'Update Footprints from Library': 'pcbnew.GlobalEdit.updateFootprints',
  'Change Footprints': 'pcbnew.GlobalEdit.changeFootprints',
  'Position/Move Exactly': 'pcbnew.InteractiveEdit.moveExact',
  'Position/Position Relative To': 'pcbnew.PositionRelative.positionRelative',
  'Position/Interactive Offset Tool': 'pcbnew.PositionRelative.interactiveOffsetTool',
  'Locking/Toggle Lock': 'pcbnew.EditorControl.toggleLock',
  'Net Inspection Tools/Show Net in Ratsnest': 'pcbnew.EditorControl.showNet',
  'Net Inspection Tools/Hide Net in Ratsnest': 'pcbnew.EditorControl.hideNet',
  'Net Inspection Tools/Highlight Net': 'pcbnew.EditorControl.highlightNetSelection',
  'Net Inspection Tools/Clear Net Highlighting': 'pcbnew.EditorControl.clearHighlight',
  'Align/Distribute/Align to Left': 'pcbnew.AlignAndDistribute.alignLeft',
  'Align/Distribute/Align to Horizontal Center': 'pcbnew.AlignAndDistribute.alignCenterX',
  'Align/Distribute/Align to Right': 'pcbnew.AlignAndDistribute.alignRight',
  'Align/Distribute/Align to Top': 'pcbnew.AlignAndDistribute.alignTop',
  'Align/Distribute/Align to Vertical Center': 'pcbnew.AlignAndDistribute.alignCenterY',
  'Align/Distribute/Align to Bottom': 'pcbnew.AlignAndDistribute.alignBottom',
  'Align/Distribute/Distribute Horizontally by Centers': 'pcbnew.AlignAndDistribute.distributeHorizontallyCenters',
  'Align/Distribute/Distribute Horizontally with Even Gaps': 'pcbnew.AlignAndDistribute.distributeHorizontallyGaps',
  'Align/Distribute/Distribute Vertically by Centers': 'pcbnew.AlignAndDistribute.distributeVerticallyCenters',
  'Align/Distribute/Distribute Vertically with Even Gaps': 'pcbnew.AlignAndDistribute.distributeVerticallyGaps',
  'Enter Group': 'common.Interactive.groupEnter',
  'Leave Group': 'common.Interactive.groupLeave',
  'Apply Design Block Layout': 'pcbnew.InteractiveDrawing.applyDesignBlockLayout',
  'Place Linked Design Block': 'pcbnew.InteractiveDrawing.placeLinkedDesignBlock',
  'Save to Linked Design Block': 'pcbnew.InteractiveDrawing.saveToLinkedDesignBlock',
  'Shape Modification/Simplify Polygons': 'pcbnew.InteractiveEdit.simplifyPolygons',
  'Shape Modification/Move Midpoint To': 'pcbnew.InteractiveEdit.moveMidpoint',
  'Shape Modification/Create Corner': 'pcbnew.PointEditor.addCorner',
  'Shape Modification/Chamfer Corner': 'pcbnew.PointEditor.chamferCorner',
  'Shape Modification/Edit Corners': 'pcbnew.InteractiveEdit.editVertices',
  'Shape Modification/Fillet Lines': 'pcbnew.InteractiveEdit.filletLines',
  'Shape Modification/Chamfer Lines': 'pcbnew.InteractiveEdit.chamferLines',
  'Shape Modification/Dogbone Corners': 'pcbnew.InteractiveEdit.dogboneCorners',
  'Zones/Draft Fill Selected Zone(s)': 'pcbnew.ZoneFiller.zoneFill',
  'Zones/Fill All Zones': 'pcbnew.ZoneFiller.zoneFillAll',
  'Zones/Unfill Selected Zone(s)': 'pcbnew.ZoneFiller.zoneUnfill',
  'Zones/Unfill All Zones': 'pcbnew.ZoneFiller.zoneUnfillAll',
  'Zones/Merge Zones': 'pcbnew.EditorControl.zoneMerge',
  'Zones/Duplicate Zone onto Layer': 'pcbnew.EditorControl.zoneDuplicate',
  'Zones/Add a Zone Cutout': 'pcbnew.InteractiveDrawing.zoneCutout',
  'Zones/Add a Similar Zone': 'pcbnew.InteractiveDrawing.similarZone',
  'Zones/Zone Priority/Move to Top': 'pcbnew.EditorControl.zonePriorityMoveToTop',
  'Zones/Zone Priority/Raise': 'pcbnew.EditorControl.zonePriorityRaise',
  'Zones/Zone Priority/Lower': 'pcbnew.EditorControl.zonePriorityLower',
  'Zones/Zone Priority/Move to Bottom': 'pcbnew.EditorControl.zonePriorityMoveToBottom',
  'Zones/Zone Manager': 'pcbnew.Control.zonesManager',
  'Create from Selection/Create Outsets from Selection': 'pcbnew.Convert.outsetItems',
  'Create from Selection/Create Polygon from Selection': 'pcbnew.Convert.convertToPoly',
  'Create from Selection/Create Zone from Selection': 'pcbnew.Convert.convertToZone',
  'Create from Selection/Create Rule Area from Selection': 'pcbnew.Convert.convertToKeepout',
  'Create from Selection/Create Arc from Selection': 'pcbnew.Convert.convertToArc',
  'Create from Selection/Create Lines from Selection': 'pcbnew.Convert.convertToLines',
  'Create from Selection/Create Tracks from Selection': 'pcbnew.Convert.convertToTracks',
  'Create from Selection/Create Array': 'pcbnew.Array.createArray',
  'Grouping/Group Items': 'common.Interactive.group',
  'Grouping/Ungroup Items': 'common.Interactive.ungroup',
  'Grouping/Add Items': 'common.Interactive.addToGroup',
  'Grouping/Remove Items': 'common.Interactive.removeFromGroup',
  Cut: 'common.Interactive.cut',
  Copy: 'common.Interactive.copy',
  'Copy with Reference': 'pcbnew.InteractiveMove.copyWithReference',
  'Copy as Text': 'common.Interactive.copyAsText',
  Paste: 'common.Interactive.paste',
  'Paste Special': 'common.Interactive.pasteSpecial',
  Duplicate: 'common.Interactive.duplicate',
  Delete: 'common.Interactive.delete',
  'Select All': 'common.Interactive.selectAll',
  'Unselect All': 'common.Interactive.unselectAll',
  'Copy Pad Properties to Default': 'pcbnew.PadTool.CopyPadSettings',
  'Paste Default Pad Properties to Selected': 'pcbnew.PadTool.ApplyPadSettings',
  'Push Pad Properties to Other Pads': 'pcbnew.PadTool.PushPadSettings',
  'Get and Move Footprint': 'pcbnew.InteractiveEdit.FindMove',
  'Grid/Grid Origin': 'common.Control.editGridOrigin',
  // 佈線工具的選單（PCB_ROUTER_MENUS）
  Cancel: 'common.Interactive.cancel',
  Finish: 'common.Interactive.finish',
  'Clear Net Highlighting': 'pcbnew.EditorControl.clearHighlight',
  'Route From Other End': 'pcbnew.InteractiveRouter.ContinueFromEnd',
  'Attempt Finish': 'pcbnew.InteractiveRouter.AttemptFinish',
  'Route Single Track': 'pcbnew.InteractiveRouter.SingleTrack',
  'Route Differential Pair': 'pcbnew.InteractiveRouter.DiffPair',
  'Undo Last Segment': 'pcbnew.InteractiveRouter.UndoLastSegment',
  'Place Through Via': 'pcbnew.InteractiveRouter.PlaceVia',
  'Place Blind/Buried Via': 'pcbnew.InteractiveRouter.PlaceBlindVia',
  'Place Microvia': 'pcbnew.InteractiveRouter.PlaceMicroVia',
  'Select Layer and Place Through Via': 'pcbnew.InteractiveRouter.SelLayerAndPlaceVia',
  'Select Layer and Place Blind/Buried Via': 'pcbnew.InteractiveRouter.SelLayerAndPlaceBlindVia',
  'Select Layer and Place Micro Via': 'pcbnew.InteractiveRouter.SelLayerAndPlaceMicroVia',
  'Switch Track Posture': 'pcbnew.InteractiveRouter.SwitchPosture',
  'Track Corner Mode/Track Corner Mode Switch': 'pcbnew.InteractiveRouter.SwitchRoundingToNext',
  'Track Corner Mode/Track Corner Mode 45': 'pcbnew.InteractiveRouter.SwitchRounding45',
  'Track Corner Mode/Track Corner Mode Arc 45': 'pcbnew.InteractiveRouter.SwitchRoundingArc45',
  'Track Corner Mode/Track Corner Mode 90': 'pcbnew.InteractiveRouter.SwitchRounding90',
  'Track Corner Mode/Track Corner Mode Arc 90': 'pcbnew.InteractiveRouter.SwitchRoundingArc90',
  'Interactive Router Settings': 'pcbnew.InteractiveRouter.SettingsDialog',
  'Update All Tuning Patterns': 'pcbnew.Generator.regenerateAllTuning',
  // 調長工具的選單（PCB_TUNER_MENU）
  'Increase Spacing': 'pcbnew.lengthTuner.SpacingIncrease',
  'Decrease Spacing': 'pcbnew.lengthTuner.SpacingDecrease',
  'Increase Amplitude': 'pcbnew.lengthTuner.AmplIncrease',
  'Decrease Amplitude': 'pcbnew.lengthTuner.AmplDecrease',
  'Length Tuning Settings': 'pcbnew.LengthTuner.Settings',
};

registerMenuLabels(PCB_CONTEXT_ACTIONS);

/** 選取中的一個物件的種類（App 依節點判斷）；`null` 是沒有記錄的物件（標註、表格、條碼、圖片…）。 */
export type PcbItemKind = 'footprint' | 'pad' | 'track' | 'via' | 'text' | 'group' | 'group-linked' | 'zone' | 'shape' | 'tuning' | null;

const SINGLE: readonly PcbContextKind[] = ['footprint', 'pad', 'track', 'via', 'text', 'zone', 'shape'];

/** 沒有記錄的單一物件：一般物件單選選單的共同項目（群組的選單是群組專用的，不算）。 */
export const PCB_CONTEXT_GENERIC: MenuEntry[] = SINGLE.map((k) => PCB_CONTEXT_MENUS[k]).reduce((acc, m) => intersectMenus(acc, m));

/** 多選且不是記錄過的組合：兩個封裝與兩條走線的共同項目（多選才有的 Move Individually、Align/Distribute…都在）。 */
export const PCB_CONTEXT_MULTI: MenuEntry[] = intersectMenus(PCB_CONTEXT_MENUS['footprint-pair'], PCB_CONTEXT_MENUS.tracks);

type Sub = Extract<MenuEntry, { type: 'menu' }>;

/** 三個以上才有的 Distribute 那一段（Align/Distribute 子選單的分隔線之後）。 */
const DISTRIBUTE: MenuEntry[] = (() => {
  const sub = PCB_CONTEXT_MENUS.footprints.find((e): e is Sub => e.type === 'menu' && e.label === 'Align/Distribute')?.items ?? [];
  const i = sub.findIndex((e) => e.type === 'item' && e.label.startsWith('Distribute'));
  return i > 0 ? sub.slice(i - 1) : [];
})();

/**
 * 依選取數量調整多選選單（rec-pcb27／28：兩個時有 Clearance Resolution、沒有 Distribute；三個時相反）。
 * 走線三條以上沒有錄到，照封裝的規則推定。
 */
function forCount(items: MenuEntry[], n: number): MenuEntry[] {
  let out = items;
  if (n !== 2) out = out.filter((e) => !(e.type === 'item' && e.label === 'Clearance Resolution'));
  out = out.map((e) => {
    if (e.type !== 'menu' || e.label !== 'Align/Distribute') return e;
    const base = e.items.filter((x, i) => !(x.type === 'item' && x.label.startsWith('Distribute')) && !(x.type === 'separator' && e.items[i + 1]?.type === 'item' && (e.items[i + 1] as { label: string }).label.startsWith('Distribute')));
    return { ...e, items: n >= 3 ? [...base, ...DISTRIBUTE] : base };
  });
  return tidySeparators(out);
}

/**
 * 選取內容的右鍵選單：沒有選取是 `none`；一個物件用它的記錄（沒記錄的用共同項目）；多個封裝、多條走線（含弧形走線）
 * 用各自的多選記錄；焊盤加封裝用 `pad-footprint`；其他混選用 PCB_CONTEXT_MULTI 再與各物件的單選選單取交集
 * （例如有文字時沒有 Route Selected），多選才有的項目保留。最後依數量調整 Clearance Resolution 與 Distribute。
 */
export function composePcbContextMenu(kinds: readonly PcbItemKind[]): MenuEntry[] {
  if (kinds.length === 0) return PCB_CONTEXT_MENUS.none;
  const n = kinds.length;
  if (n === 1) return kinds[0] ? PCB_CONTEXT_MENUS[kinds[0]] : PCB_CONTEXT_GENERIC;
  // 連結到設計區塊的群組和其他物件一起選：當成一般群組（rec-pcb42 只錄到單選）
  if (kinds.includes('group-linked')) return composePcbContextMenu(kinds.map((k) => (k === 'group-linked' ? 'group' : k)));
  // 群組與其他物件一起選：群組當成封裝組合，但只給全部是封裝時才有的項目（Update Footprints from Library...、
  // Change Footprints...、Attributes）拿掉，沒有直接選到封裝時也沒有 Pack and Move Footprints（rec-pcb29 ctx-grpadd：
  // 群組＋焊盤；rec-pcb31 ctx-grpfp：群組＋封裝）。群組與走線等的組合沒有錄到，照同一規則推定。
  if (kinds.includes('group')) {
    const m = composePcbContextMenu(kinds.map((k) => (k === 'group' ? 'footprint' : k)));
    const fpOnly = new Set(['Update Footprints from Library', 'Change Footprints']);
    const hasFp = kinds.includes('footprint');
    return filterPaths(m, '', (p) => !fpOnly.has(p) && !p.startsWith('Attributes/') && (hasFp || p !== 'Pack and Move Footprints'));
  }
  const uniq = [...new Set(kinds)];
  if (uniq.length === 1 && uniq[0] === 'footprint') return n === 2 ? PCB_CONTEXT_MENUS['footprint-pair'] : PCB_CONTEXT_MENUS.footprints;
  if (uniq.length === 1 && uniq[0] === 'track') return forCount(PCB_CONTEXT_MENUS.tracks, n);
  if (uniq.every((k) => k === 'pad' || k === 'footprint')) return forCount(PCB_CONTEXT_MENUS['pad-footprint'], n);
  const singles = new Set(SINGLE.flatMap((k) => paths(PCB_CONTEXT_MENUS[k])));
  const multiOnly = new Set(paths(PCB_CONTEXT_MULTI).filter((p) => !singles.has(p)));
  const allowed = new Set(paths(uniq.map((k) => (k ? PCB_CONTEXT_MENUS[k] : PCB_CONTEXT_GENERIC)).reduce((acc, m) => intersectMenus(acc, m))));
  return forCount(filterPaths(PCB_CONTEXT_MULTI, '', (p) => multiOnly.has(p) || allowed.has(p)), n);
}

function entryPaths(e: MenuEntry, prefix: string): string[] {
  if (e.type === 'separator') return [];
  const p = `${prefix}${normLabel(e.label)}`;
  return e.type === 'menu' ? [p, ...e.items.flatMap((x) => entryPaths(x, `${p}/`))] : [p];
}

const paths = (items: MenuEntry[]): string[] => items.flatMap((e) => entryPaths(e, ''));

function filterPaths(items: MenuEntry[], prefix: string, keep: (p: string) => boolean): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of items) {
    if (e.type === 'separator') {
      out.push(e);
      continue;
    }
    const p = `${prefix}${normLabel(e.label)}`;
    if (e.type === 'menu') {
      const sub = filterPaths(e.items, `${p}/`, keep);
      if (sub.some((x) => x.type !== 'separator')) out.push({ ...e, items: sub });
    } else if (keep(p)) out.push(e);
  }
  return tidySeparators(out);
}

/**
 * Locking 子選單：選取的物件都鎖住時是 Unlock，否則 Lock（rec-pcb27 locked：鎖住的封裝顯示 Unlock）。
 * 混合鎖定狀態時 KiCad 顯示哪一個沒有記錄，推定為 Lock。
 */
export function lockingSubmenu(items: MenuEntry[], allLocked: boolean): MenuEntry[] {
  return items.map((e) =>
    e.type === 'menu' && e.label === 'Locking'
      ? { ...e, items: e.items.map((x) => (x.type === 'item' && (x.label === 'Lock' || x.label === 'Unlock') ? { ...x, label: allLocked ? 'Unlock' : 'Lock' } : x)) }
      : e,
  );
}

/**
 * 進入群組時：Select 子選單之後多一項 Leave Group（rec-pcb29 ctx-grpin：進入後選 P2 是封裝的選單加上這一項；
 * rec-pcb30 ctx-grpleave：成員全選時是兩個封裝的選單加上這一項）。
 */
export function withLeaveGroup(items: MenuEntry[]): MenuEntry[] {
  if (items.some((e) => e.type === 'item' && e.label === 'Leave Group')) return items;
  const i = items.findIndex((e) => e.type === 'menu' && e.label === 'Select');
  const out = [...items];
  out.splice(i + 1, 0, { type: 'item', label: 'Leave Group', key: '', checkable: false });
  return out;
}

/** PCB 編輯器 Grid 子選單的格點（KiCad 10 預設的格點清單，取自記錄）：選單文字與 mm。 */
export const PCB_GRID_PRESETS: readonly { label: string; mm: number }[] = (PCB_CONTEXT_MENUS.none.find((e): e is Extract<MenuEntry, { type: 'menu' }> => e.type === 'menu' && e.label === 'Grid')?.items ?? []).flatMap((e) => {
  const m = e.type === 'item' ? /^([\d.]+) mm \(/.exec(e.label) : null;
  return m && e.type === 'item' ? [{ label: e.label, mm: Number(m[1]) }] : [];
});
