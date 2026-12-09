// 群組（PCB 15-H2；原理圖 13B D15-32 用同一個格式）：`(group "名稱" (uuid …) [(locked yes)] [(lib_id "庫:區塊")] (members uuid…))`，
// 成員是頂層物件（封裝、走線、過孔、覆銅、板面圖形…；原理圖的符號、導線、標籤…）或其他群組的 uuid。規則取自 KiCad 10.0.8 的錄製（scripts/kicad10-ui/dialogs/rec-pcb28／29／30.sh），
// 每條的來源寫在函式說明；沒有量到的寫「推定」。
import { SList, atomText, list } from '../sexpr/types';
import { newUuid } from '../uuid';

const uuidOf = (n: SList): string => n.text('uuid') ?? '';

export const isGroup = (n: SList): boolean => n.head === 'group';

/** 群組的名稱（`(group "" …)` 是沒有名稱）。 */
export const groupName = (g: SList): string => g.argText(0) ?? '';

export function setGroupName(g: SList, name: string): void {
  g.items[1] = name;
}

/** Group Properties 的 Library link（`(lib_id "L:B")`，rec-pcb31 grplib）；沒有時是空字串。 */
export const groupLibId = (g: SList): string => g.text('lib_id') ?? '';

/** 設定 Library link：寫在 uuid（與 locked）之後、members 之前（rec-pcb31 grplib；和 locked 同時有時的順序是推定）；空字串拿掉。 */
export function setGroupLibId(g: SList, id: string): void {
  const old = g.child('lib_id');
  if (!id) {
    if (old) g.items.splice(g.items.indexOf(old), 1);
    return;
  }
  const fresh = list('lib_id', id);
  if (old) {
    g.items[g.items.indexOf(old)] = fresh;
    return;
  }
  const m = g.child('members');
  g.items.splice(m ? g.items.indexOf(m) : g.items.length, 0, fresh);
}

/** 成員的 uuid（檔案裡的順序）。 */
export function groupMembers(g: SList): string[] {
  return (g.child('members')?.atoms() ?? []).map((a) => atomText(a) ?? '').filter((u) => u);
}

/** 設定成員：去重後依 uuid 字串排序（KiCad 存檔的順序：rec-pcb28 group3 的 …10、…15、…21）。 */
export function setGroupMembers(g: SList, uuids: readonly string[]): void {
  const sorted = [...new Set(uuids)].sort();
  const m = g.child('members');
  const fresh = list('members', ...sorted);
  if (m) g.items[g.items.indexOf(m)] = fresh;
  else g.items.push(fresh);
}

/** 新群組：`(group "" (uuid 新) (members 排序後的 uuid))`（rec-pcb28 group：Group Items 寫出的格式）。 */
export function makeGroup(uuids: readonly string[], name = ''): SList {
  const g = list('group', name, list('uuid', newUuid()));
  setGroupMembers(g, uuids);
  return g;
}

/** 板上的群組關係：成員 uuid → 直屬的群組；uuid → 頂層節點（含群組）。 */
export interface GroupIndex {
  groups: SList[];
  parentOf: Map<string, SList>;
  byUuid: Map<string, SList>;
}

export function groupIndex(root: SList): GroupIndex {
  const groups: SList[] = [];
  const parentOf = new Map<string, SList>();
  const byUuid = new Map<string, SList>();
  for (const c of root.lists()) {
    const u = uuidOf(c);
    if (u) byUuid.set(u, c);
    if (c.head === 'group') groups.push(c);
  }
  for (const g of groups) for (const u of groupMembers(g)) if (!parentOf.has(u)) parentOf.set(u, g);
  return { groups, parentOf, byUuid };
}

/**
 * 點選時實際選到的群組：物件所在、最外層的群組；`inside` 是目前進入的群組，選到的是它底下那一層（物件本身或子群組）。
 * 不在任何群組（或就在進入的群組底下）時回傳 undefined（rec-pcb29 grpsel：點 P2 選到整個群組；grpenter：進入後點 P2 選到 P2）。
 */
export function selectableGroupOf(idx: GroupIndex, node: SList, inside?: SList | null): SList | undefined {
  let g = idx.parentOf.get(uuidOf(node));
  if (!g || g === inside) return undefined;
  let top = g;
  for (;;) {
    const up = idx.parentOf.get(uuidOf(top));
    if (!up || up === inside) return top;
    top = up;
    if (top === g) return top; // 循環的保護
  }
}

/** 群組裡所有非群組的頂層物件（巢狀的也算）。 */
export function groupLeaves(idx: GroupIndex, g: SList, seen = new Set<SList>()): SList[] {
  if (seen.has(g)) return [];
  seen.add(g);
  const out: SList[] = [];
  for (const u of groupMembers(g)) {
    const n = idx.byUuid.get(u);
    if (!n) continue;
    if (n.head === 'group') out.push(...groupLeaves(idx, n, seen));
    else out.push(n);
  }
  return out;
}

/** 群組本身與底下所有的子群組。 */
export function groupTree(idx: GroupIndex, g: SList, seen = new Set<SList>()): SList[] {
  if (seen.has(g)) return [];
  seen.add(g);
  const out = [g];
  for (const u of groupMembers(g)) {
    const n = idx.byUuid.get(u);
    if (n?.head === 'group') out.push(...groupTree(idx, n, seen));
  }
  return out;
}

/**
 * 從群組拿掉成員；剩不到兩個成員時整個群組拿掉（rec-pcb29 grpenter：兩個成員的群組移出 P2 後，存檔沒有群組了）。
 * 回傳群組是否還在。
 */
export function removeFromGroup(root: SList, g: SList, uuids: ReadonlySet<string>): boolean {
  const left = groupMembers(g).filter((u) => !uuids.has(u));
  if (left.length < 2) {
    const i = root.items.indexOf(g);
    if (i >= 0) root.items.splice(i, 1);
    return false;
  }
  setGroupMembers(g, left);
  return true;
}

/**
 * 複製群組（Duplicate）：成員逐一用 `cloneLeaf` 複製（uuid 換新），巢狀的群組也複製一份，新群組的成員是複本的 uuid、
 * 名稱相同（rec-pcb29 grpdup：群組（P2、B1）複製後多一個沒有名稱的群組，成員是兩個複本）。巢狀群組的複製是推定。
 * 回傳所有新節點（物件在前、群組在後）與最上層的新群組。
 */
export function cloneGroupTree(idx: GroupIndex, g: SList, cloneLeaf: (n: SList) => SList, seen = new Set<SList>()): { nodes: SList[]; group: SList } {
  seen.add(g);
  const nodes: SList[] = [];
  const groups: SList[] = [];
  const members: string[] = [];
  for (const u of groupMembers(g)) {
    const n = idx.byUuid.get(u);
    if (!n || seen.has(n)) continue;
    if (n.head === 'group') {
      const sub = cloneGroupTree(idx, n, cloneLeaf, seen);
      for (const x of sub.nodes) (x.head === 'group' ? groups : nodes).push(x);
      members.push(uuidOf(sub.group));
    } else {
      const c = cloneLeaf(n);
      nodes.push(c);
      members.push(uuidOf(c));
    }
  }
  const group = makeGroup(members, groupName(g));
  return { nodes: [...nodes, ...groups, group], group };
}

/**
 * 刪除物件時把它們從所屬的群組拿掉：剩不到兩個成員的群組一起刪除（與 Remove Items 相同，推定），被刪除的群組再從它的上層拿掉。
 * 回傳要刪除的群組與要修改的群組（呼叫端放進同一步復原）。
 */
export function detachPlan(idx: GroupIndex, removed: ReadonlySet<string>): { drop: SList[]; edit: Map<SList, string[]> } {
  const gone = new Set(removed);
  const drop: SList[] = [];
  const edit = new Map<SList, string[]>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const g of idx.groups) {
      if (gone.has(uuidOf(g))) continue;
      const all = groupMembers(g);
      const left = all.filter((u) => !gone.has(u) && idx.byUuid.has(u));
      if (left.length === all.length) continue;
      if (left.length < 2) {
        gone.add(uuidOf(g));
        drop.push(g);
        edit.delete(g);
        changed = true;
      } else edit.set(g, left);
    }
  }
  return { drop, edit };
}
