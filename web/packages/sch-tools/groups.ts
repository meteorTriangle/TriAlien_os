// 【v10】原理圖群組（Groups）、跳線（Jumpers）、匯流排展開（unfoldBus）與網路類別／匯流排別名。
import { SList, sym, type Node } from '@webos/eda-core';

// ───────────── 群組（Groups） ─────────────

export interface SchGroup {
  name: string;
  id: string;
  locked: boolean;
  members: string[];
}

export function parseGroups(docRoot: SList): SchGroup[] {
  return docRoot.children('group').map((g) => ({
    name: g.argText(0) ?? '',
    id: g.text('id') ?? '',
    locked: g.items.some((x) => x instanceof SList && x.head === 'locked' && x.argText(0) === 'yes'),
    members: g.child('members')?.items.filter((x): x is string => typeof x === 'string') ?? [],
  }));
}

export function buildGroupNode(group: SchGroup): SList {
  const items: Node[] = [
    sym('group'),
    group.name,
    new SList([sym('id'), group.id]),
  ];
  if (group.locked) items.push(new SList([sym('locked'), sym('yes')]));
  items.push(new SList([sym('members'), ...group.members]));
  return new SList(items);
}

// ───────────── 跳線（Jumpers） ─────────────

/** 解析跳線腳位組（例如 `[["1","2"],["3","4"]]`），並回傳與指定腳位內部相連的所有腳位。 */
export function jumperPeers(groups: readonly (readonly string[])[], pin: string): string[] {
  for (const g of groups) {
    if (g.includes(pin)) return [...g];
  }
  return [pin];
}

// ───────────── 匯流排展開（Unfold Bus，快捷鍵 C） ─────────────

/**
 * 解析 KiCad 匯流排名稱為個別網路名稱：
 * - `DATA[0..7]` → `DATA0` .. `DATA7`
 * - `SPI{MOSI MISO SCK}` → `SPI.MOSI`, `SPI.MISO`, `SPI.SCK`
 * - `{A B C}` → `A`, `B`, `C`
 */
export function expandBusMembers(busName: string): string[] {
  const vec = /^(.+?)\[(\d+)\.\.(\d+)\]$/.exec(busName.trim());
  if (vec) {
    const prefix = vec[1]!;
    const a = Number(vec[2]);
    const b = Number(vec[3]);
    const step = a <= b ? 1 : -1;
    const out: string[] = [];
    for (let i = a; step > 0 ? i <= b : i >= b; i += step) out.push(`${prefix}${i}`);
    return out;
  }
  const grp = /^(.*)\{([^}]+)\}$/.exec(busName.trim());
  if (grp) {
    const prefix = grp[1]!.trim();
    const members = grp[2]!.trim().split(/[\s,]+/).filter(Boolean);
    return prefix ? members.map((m) => `${prefix}.${m}`) : members;
  }
  return busName.trim() ? [busName.trim()] : [];
}

// ───────────── 匯流排別名與網路類別 ─────────────

export interface BusAlias {
  name: string;
  members: string[];
}

export function resolveBusAlias(busName: string, aliases: readonly BusAlias[]): string[] {
  const found = aliases.find((a) => a.name === busName);
  if (found) return found.members.flatMap((m) => expandBusMembers(m));
  return expandBusMembers(busName);
}

export interface NetClassRule {
  name: string;
  patterns: string[];
  clearanceMm?: number;
  trackWidthMm?: number;
}

export function matchNetClass(netName: string, rules: readonly NetClassRule[]): string {
  for (const r of rules) {
    for (const pat of r.patterns) {
      const re = new RegExp(`^${pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
      if (re.test(netName)) return r.name;
    }
  }
  return 'Default';
}
