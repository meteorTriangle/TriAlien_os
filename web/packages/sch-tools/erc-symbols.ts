import { getAt, readSheet, unitLetters, type SList, type SymPin } from '@webos/eda-core';
import type { ErcEnv, Placed } from './erc-core';
import { symItem } from './erc-core';
import type { GItem } from './graph';
import { ercItem } from './erc-types';
import { designConnectivity } from './design-connectivity';
import type { ErcItem } from './erc-types';

const nick = (id: string): string | undefined => (id.includes(':') ? id.slice(0, id.indexOf(':')) : undefined);

/** 內建的文字變數（`${NAME}`）；符號自己的欄位名稱與專案的 text_variables 另外處理。 */
const BUILTIN_VARS = new Set([
  'REFERENCE', 'VALUE', 'FOOTPRINT', 'DATASHEET', 'FOOTPRINT_LIBRARY', 'FOOTPRINT_NAME', 'UNIT', 'SYMBOL_LIBRARY', 'SYMBOL_NAME', 'SYMBOL_DESCRIPTION', 'SYMBOL_KEYWORDS',
  'ISSUE_DATE', 'CURRENT_DATE', 'REVISION', 'TITLE', 'COMPANY', 'COMMENT1', 'COMMENT2', 'COMMENT3', 'COMMENT4', 'COMMENT5', 'COMMENT6', 'COMMENT7', 'COMMENT8', 'COMMENT9',
  'FILENAME', 'FILEPATH', 'PROJECTNAME', 'PAPER', 'SHEETNAME', 'SHEETPATH', 'SHEETFILE', '#', '##', 'INTERSHEET_REFS', 'CONNECTION_TYPE', 'CLASS', 'DNP', 'EXCLUDE_FROM_BOM',
  'EXCLUDE_FROM_BOARD', 'EXCLUDE_FROM_SIM', 'ITEM_NUMBER', 'QUANTITY', 'NET_CLASS', 'NET_NAME', 'SHORT_NET_NAME', 'OP', 'LAYER', 'KICAD_VERSION', 'ASSEMBLY_VARIANT', 'ASSEMBLY_VARIANT_DESCRIPTION',
]);

/** 取出 `${…}` 變數名稱（含 `${REF:FIELD}` 的跨參考寫法與 `${NET_NAME(1)}` 這種函式寫法；轉義的 `\${` 不算）。 */
export function textVariables(text: string): string[] {
  const out: string[] = [];
  const re = /(?<!\\)\$\{([^{}]*)\}/g;
  for (let m = re.exec(text); m; m = re.exec(text)) out.push(m[1]!);
  return out;
}

function checkTextVars(env: ErcEnv): void {
  const { graph, ctx, c } = env;
  const vars = ctx.textVariables;
  if (!vars) return;
  const known = (v: string, fields: ReadonlySet<string>): boolean => {
    const name = v.replace(/\(.*\)$/, '').replace(/^[^:]+:/, '');
    return BUILTIN_VARS.has(v) || BUILTIN_VARS.has(name) || vars.has(v) || fields.has(v) || fields.has(name) || v.includes(':');
  };
  const seen = new Set<SList>();
  for (const inst of graph.design.sheets) {
    if (seen.has(inst.doc.root)) continue;
    seen.add(inst.doc.root);
    for (const head of ['text', 'text_box'] as const) {
      for (const t of inst.doc.children(head)) {
        const txt = t.argText(0) ?? '';
        const unknown = textVariables(txt).filter((v) => !known(v, new Set()));
        if (unknown.length === 0) continue;
        const a = getAt(t);
        const label = head === 'text' ? 'Graphic Text' : 'Graphic Text Box';
        c.add('unresolved_variable', 'Unresolved text variable', [{ description: `${label} '${txt}'`, pos: { x: a.x, y: a.y }, uuid: t.text('uuid') ?? '', node: t, sheet: inst }], inst);
      }
    }
  }
}

/** `*`／`?` 萬用字元比對（整串、不分大小寫）。含 `:` 的過濾條件比對完整的 `庫:名稱`，否則只比對名稱。 */
export function globMatch(glob: string, text: string): boolean {
  const re = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'si');
  return re.test(text);
}

/** 符號（reference、單元、庫連結）相關的檢查。 */
export function checkSymbols(env: ErcEnv): void {
  const { placed, ctx, c, graph } = env;
  const root = graph.design.sheets[0]!;
  const seen = new Set<unknown>();
  for (const p of placed) {
    // 同一個圖紙檔被多個實例重複使用時，庫連結問題只報一次，並記在根圖紙
    if (seen.has(p.node)) continue;
    seen.add(p.node);
    if (ctx.symLibs) {
      const n = nick(p.libId);
      if (n !== undefined && !ctx.symLibs.has(n)) c.add('lib_symbol_issues', `The current configuration does not include the symbol library '${n}'`, [symItem(p)], root);
    }
    if (ctx.fpLibs && p.footprint !== '') {
      const n = nick(p.footprint);
      if (n !== undefined && !ctx.fpLibs.has(n)) c.add('footprint_link_issues', `The current configuration does not include the footprint library '${n}'`, [symItem(p)], root);
    }
    // 符號庫的 ki_fp_filters（空白分隔的萬用字元）：指派的封裝名稱必須符合其中之一
    const filters = (p.shape?.properties.get('ki_fp_filters') ?? '').trim();
    if (filters !== '' && !p.isPower) {
      const fpName = p.footprint.includes(':') ? p.footprint.slice(p.footprint.indexOf(':') + 1) : p.footprint;
      if (!filters.split(/\s+/).some((g) => globMatch(g, g.includes(':') ? p.footprint : fpName))) c.add('footprint_filter', `Assigned footprint (${fpName.toLowerCase()}) doesn't match footprint filters (${filters})`, [symItem(p)], root);
    }
    for (const prop of p.node.children('property')) {
      const name = prop.argText(0) ?? '';
      if (name !== name.trim()) {
        const a = getAt(prop);
        c.add('field_name_whitespace', `Field name has leading or trailing whitespace: '${name}'`, [symItem(p), { description: `Field ${name} '${prop.argText(1) ?? ''}'`, pos: { x: a.x, y: a.y }, uuid: '', node: prop, sheet: p.inst }], p.inst);
      }
    }
  }
  multiUnit(env);
  pinNotation(env);
  if (ctx.annotationChecks !== false) annotation(env);
  checkTextVars(env);
}

/** 以參考編號分組（電源符號、虛擬符號、未註記的 `?` 不分組以外的單元檢查）。 */
function groupByRef(placed: Placed[]): Map<string, Placed[]> {
  const m = new Map<string, Placed[]>();
  for (const p of placed) {
    if (p.isPower || p.ref.startsWith('#')) continue;
    let a = m.get(p.ref);
    if (!a) m.set(p.ref, (a = []));
    a.push(p);
  }
  return m;
}

/** 同一個參考編號的不同單元（或重複放置）裡，腳號相同的腳位接到不同的 net。 */
function differentUnitNet(env: ErcEnv, ref: string, group: Placed[]): void {
  const { graph, c } = env;
  const byNumber = new Map<string, GItem[]>();
  for (const it of graph.items) {
    if (it.kind !== 'pin' || !group.some((g) => g.node === it.node && g.inst === it.sheet)) continue;
    const n = it.pin!.number;
    let a = byNumber.get(n);
    if (!a) byNumber.set(n, (a = []));
    a.push(it);
  }
  const name = (p: GItem): string => {
    const net = graph.nets[graph.subs[p.sub]!.net]!;
    return net.drivers[0]?.name ?? `unconnected-(${ref}${p.pin!.unitLabel}-${p.pin!.name}-Pad${p.pin!.number})`;
  };
  for (const [n, pins] of byNumber) {
    if (pins.length < 2) continue;
    const first = pins[0]!;
    const other = pins.find((p) => graph.subs[p.sub]!.net !== graph.subs[first.sub]!.net);
    if (!other) continue;
    const nameA = name(first);
    const nameB = name(other);
    c.add('different_unit_net', `Pin ${n} is connected to both ${nameA === nameB ? nameA + '_1' : nameA} and ${nameB}`, [ercItem(first), ercItem(other)], first.sheet);
  }
}

function multiUnit(env: ErcEnv): void {
  const { placed, c } = env;
  for (const [ref, group] of groupByRef(placed)) {
    const shape = group.find((g) => g.shape)?.shape;
    if (!shape || shape.unitCount < 2) continue;
    const units = new Set(group.map((g) => g.unit));
    const missing: string[] = [];
    for (let u = 1; u <= shape.unitCount; u++) if (!units.has(u)) missing.push(unitLetters(u));
    // 放了跟單元數一樣多（或更多）的符號就不報（kicad-cli 的行為：同一單元放兩次不會報缺單元）
    if (missing.length > 0 && group.length < shape.unitCount) {
      c.add('missing_unit', `Symbol ${ref} has unplaced units [ ${missing.join(', ')} ]`, [symItem(group[0]!)], group[0]!.inst);
      // 沒放的單元裡有 input、雙向、電源輸入腳位時另外報（單元 0 的共用腳位算在每個單元；單元代號用字母）
      const typeUnits = (type: string): string[] => {
        const out: string[] = [];
        for (let u = 1; u <= shape.unitCount; u++) {
          if (units.has(u)) continue;
          if (shape.pins.some((p) => p.type === type && (p.unit === u || p.unit === 0))) out.push(unitLetters(u));
        }
        return out;
      };
      for (const [rule, type, what] of [['missing_input_pin', 'input', 'input pins'], ['missing_bidi_pin', 'bidirectional', 'bidirectional pins'], ['missing_power_pin', 'power_in', 'input power pins']] as const) {
        const list = typeUnits(type);
        if (list.length > 0) c.add(rule, `Symbol ${ref} has ${what} in units [ ${list.join(', ')} ] that are not placed`, [symItem(group[0]!)], group[0]!.inst);
      }
    }
    differentUnitNet(env, ref, group);
    const sorted = [...group].sort((a, b) => a.unit - b.unit);
    const first = sorted[0]!;
    for (const o of sorted.slice(1)) {
      if (o.footprint !== first.footprint) c.add('different_unit_footprint', `Different footprints assigned to ${ref}${unitLetters(first.unit)} and ${ref}${unitLetters(o.unit)}`, [symItem(first), symItem(o)], first.inst);
    }
  }
}

/** KiCad 的 GUI（不是 kicad-cli）會做的註記檢查：未註記、重複的參考編號。 */
function annotation(env: ErcEnv): void {
  const { placed, c } = env;
  const bySlot = new Map<string, Placed[]>();
  for (const p of placed) {
    if (/\?$/.test(p.ref) || p.ref === '') {
      c.add('unannotated', 'Item not annotated', [symItem(p)], p.inst);
      continue;
    }
    if (p.ref.startsWith('#') && p.isPower) continue;
    const k = `${p.ref}|${p.shape && p.shape.unitCount > 1 ? p.unit : 0}`;
    let a = bySlot.get(k);
    if (!a) bySlot.set(k, (a = []));
    a.push(p);
  }
  for (const list of bySlot.values()) {
    if (list.length < 2) continue;
    const items: ErcItem[] = [symItem(list[0]!), symItem(list[1]!)];
    c.add('duplicate_reference', `Duplicate reference designator '${list[0]!.ref}'`, items, list[0]!.inst);
  }
}

/** 階層圖紙（sheet pin／階層標籤、名稱）相關的檢查。 */
export function checkSheets(env: ErcEnv): void {
  const { graph, c } = env;
  const seenDocs = new Set<unknown>();
  for (const inst of graph.design.sheets) {
    // 重複的圖紙名稱（同一個圖紙檔只檢查一次）
    if (!seenDocs.has(inst.doc)) {
      seenDocs.add(inst.doc);
      const byName = new Map<string, ReturnType<typeof readSheet>[]>();
      for (const sh of inst.doc.sheets()) {
        let a = byName.get(sh.name);
        if (!a) byName.set(sh.name, (a = []));
        a.push(sh);
      }
      for (const list of byName.values()) {
        for (let i = 1; i < list.length; i++) {
          const mk = (s: (typeof list)[number]): ErcItem => ({ description: `Hierarchical Sheet '${s.name}'`, pos: s.at, uuid: s.uuid ?? '', node: s.node, sheet: inst });
          c.add('duplicate_sheet_names', 'Duplicate sheet names within a given sheet', [mk(list[0]!), mk(list[i]!)], inst);
        }
      }
    }
  }
  // sheet pin ↔ 階層標籤
  const reportedLabels = new Set<SList>();
  for (const child of graph.design.sheets) {
    const parent = child.parent;
    if (!parent || !child.sheetNode) continue;
    const sh = readSheet(child.sheetNode);
    const labels = child.doc.hierLabels();
    const labelNames = new Set(labels.map((l) => l.argText(0) ?? ''));
    const pinNames = new Set(sh.pins.map((p) => p.name));
    for (const p of sh.pins) {
      if (!labelNames.has(p.name)) c.add('hier_label_mismatch', `Sheet pin ${p.name} has no matching hierarchical label inside the sheet`, [{ description: `Hierarchical Sheet Pin '${p.name}'`, pos: p.at, uuid: p.node.text('uuid') ?? '', node: p.node, sheet: parent }], parent);
    }
    for (const l of labels) {
      if (pinNames.has(l.argText(0) ?? '') || reportedLabels.has(l)) continue;
      reportedLabels.add(l);
      const a = getAt(l);
      c.add('hier_label_mismatch', `Hierarchical label ${l.argText(0) ?? ''} has no matching sheet pin in the parent sheet`, [{ description: `Hierarchical Label '${l.argText(0) ?? ''}'`, pos: { x: a.x, y: a.y }, uuid: l.text('uuid') ?? '', node: l, sheet: child }], child);
    }
  }
}

/**
 * KiCad 看腳號的堆疊記法 `[1,2,5-7]`：必須以 `[` 開頭、`]` 結尾，中間用逗號分開（空的項目略過、至少要有一項），
 * 項目含剛好一個 `-` 時是範圍：兩邊都是「相同的英文字首＋數字」（`A1-A3`、`01-03`），起點不可大於終點；其他項目都是一般腳號。
 * 沒有任何方括號的腳號不是堆疊記法；有方括號但不符合上面的就是格式錯誤（`stacked_pin_name`，kicad-cli 實測）。
 */
export function stackedPinNotationValid(number: string): boolean {
  if (!number.includes('[') && !number.includes(']')) return true;
  if (!number.startsWith('[') || !number.endsWith(']')) return false;
  const parts = number.slice(1, -1).split(',').filter((x) => x !== '');
  if (parts.length === 0) return false;
  for (const part of parts) {
    if (part.split('-').length !== 2) continue; // 沒有或多於一個 `-`：一般腳號
    const [a, b] = part.split('-') as [string, string];
    const ma = /^([A-Za-z]*)(\d+)$/.exec(a);
    const mb = /^([A-Za-z]*)(\d+)$/.exec(b);
    if (!ma || !mb || ma[1] !== mb[1] || Number(ma[2]) > Number(mb[2])) return false;
  }
  return true;
}

/** 接地的名稱：含 `GND`（不分大小寫），或剛好是 `VSS`、`VSSA`、`EARTH`（腳位名稱與網路名稱用同一個判斷，kicad-cli 實測）。 */
export function isGroundName(name: string): boolean {
  const u = name.toUpperCase();
  return u.includes('GND') || u === 'VSS' || u === 'VSSA' || u === 'EARTH';
}

const isPowerPin = (p: SymPin): boolean => p.type === 'power_in' || p.type === 'power_out';

/** 腳位的檢查：堆疊腳號格式錯誤（`stacked_pin_name`）、接地腳沒有接到接地網路（`ground_pin_not_ground`）。 */
function pinNotation(env: ErcEnv): void {
  const { graph, placed, c } = env;
  const pinItems = new Map<unknown, GItem[]>();
  for (const it of graph.items) {
    if (it.kind !== 'pin' || !it.pin) continue;
    const a = pinItems.get(it.pin.symbolNode);
    if (a) a.push(it);
    else pinItems.set(it.pin.symbolNode, [it]);
  }
  let netNames: ReadonlyMap<string, string> | undefined;
  const netOf = (it: GItem): string => {
    netNames ??= designConnectivity(graph.design, { includeOffBoard: true }).pinNet;
    const full = netNames.get(`${it.pin!.ref}.${it.pin!.number}`) ?? '';
    return full.slice(full.lastIndexOf('/') + 1);
  };
  for (const p of placed) {
    if (p.isPower || p.ref.startsWith('#')) continue;
    const items = (pinItems.get(p.node) ?? []).filter((i) => i.sheet === p.inst);
    for (const it of items) {
      if (!stackedPinNotationValid(it.pin!.number)) c.add('stacked_pin_name', 'Pin name resembles stacked pin', [ercItem(it)], p.inst);
    }
    // 同一個符號（單元）裡有電源腳接到接地網路時，其他名稱像接地的電源腳也必須接到接地網路
    const power = items.filter((i) => isPowerPin(i.pin!.libPin));
    if (!power.some((i) => isGroundName(netOf(i)))) continue;
    for (const it of power) {
      if (isGroundName(it.pin!.name) && !isGroundName(netOf(it))) c.add('ground_pin_not_ground', `Pin ${it.pin!.name} not connected to ground net`, [ercItem(it)], p.inst);
    }
  }
}
