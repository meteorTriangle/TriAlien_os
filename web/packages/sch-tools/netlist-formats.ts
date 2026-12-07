// KiCad 10.0.8 `kicad-cli sch export netlist` 的文字格式：OrcadPCB2、CADSTAR、PADS、Allegro（SPICE 見 `netlist-spice.ts`）。
// 格式取自 kicad-cli 在 12 個官方示範專案上的輸出（`netlist-formats.oracle.test.ts` 逐字比對，檔頭的日期與來源路徑除外）。
import type { SchConnectivity } from '@webos/eda-core';
import type { Design } from './design';
import { designConnectivity } from './design-connectivity';

export interface NetlistFormatOptions {
  /** 檔頭的來源路徑（`Source:`）；kicad-cli 寫的是它看到的根原理圖路徑。 */
  source?: string;
  /** 檔頭的時間，`YYYY-MM-DDTHH:MM:SS`；省略時用現在。 */
  date?: string;
}

interface Pin {
  number: string;
  net: string;
}

interface Part {
  ref: string;
  value: string;
  footprint: string;
  /** `<圖紙實例路徑><符號 uuid>`，OrcadPCB2 的第一欄。 */
  path: string;
  /** 所在圖紙的名稱（根圖為空字串），Allegro 的 ROOM。 */
  room: string;
  pins: Pin[];
  /** `Tolerance` 欄位（Allegro 的第三個欄位）。 */
  tolerance: string;
}

/**
 * KiCad 的 `StrNumCmp`：逐字元比較，兩邊同時遇到數字時整段數字依數值比（腳號 `2` 在 `10` 之前、`A1` 在 `B1` 之前）；
 * 數字對上非數字時照字元比（`TEST#/SDA` 在 `TEST#2` 之前，因為 `/` < `2`）。`ignoreCase` 時字母先轉大寫。
 */
export function compareNatural(a: string, b: string, ignoreCase = false): number {
  const isDigit = (c: string): boolean => c >= '0' && c <= '9';
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (isDigit(a[i]!) && isDigit(b[j]!)) {
      let n1 = 0;
      let n2 = 0;
      while (i < a.length && isDigit(a[i]!)) n1 = n1 * 10 + Number(a[i++]);
      while (j < b.length && isDigit(b[j]!)) n2 = n2 * 10 + Number(b[j++]);
      if (n1 !== n2) return n1 - n2;
      continue;
    }
    let x = a[i]!;
    let y = b[j]!;
    if (ignoreCase) {
      x = x.toUpperCase();
      y = y.toUpperCase();
    }
    if (x !== y) return x < y ? -1 : 1;
    i++;
    j++;
  }
  if (i < a.length) return 1;
  if (j < b.length) return -1;
  return 0;
}

/** 空白換成底線（OrcadPCB2、CADSTAR、PADS 的名稱欄位不能有空白）。 */
const underscored = (s: string): string => s.replace(/ /g, '_');
/** 沒有封裝的元件寫 `$noname`（OrcadPCB2）。 */
const footprintName = (p: Part): string => (p.footprint === '' ? '$noname' : underscored(p.footprint));

/** 腳號：兩個都是純數字時依數值，否則依字串。 */
const comparePin = (a: string, b: string): number => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : byteCompare(a, b));

const utf8 = new TextEncoder();
/** UTF-8 位元組順序比較（瀏覽器沒有 `Buffer`）。 */
function byteCompare(a: string, b: string): number {
  const x = utf8.encode(a);
  const y = utf8.encode(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

/**
 * 各圖紙實例的頁碼。KiCad 載入時會處理重複（或空白）的頁碼：依序走訪，頁碼已被用掉的圖紙改成最小的未使用正整數
 * （CM5_MINIMA_3 的 USB 與 PCIe-M2 都寫 7，PCIe-M2 變成 2）。
 */
export function effectivePages(design: Design): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const s of design.sheets) {
    let page = s.page;
    if (page === '' || used.has(page)) {
      let n = 1;
      while (used.has(String(n))) n++;
      page = String(n);
    }
    used.add(page);
    out.set(s.instancePath, page);
  }
  return out;
}

/**
 * 依 KiCad 的順序列出元件：圖紙依頁碼（`Hierarchy()` 的順序），同一張圖紙內依符號在檔案中的順序；
 * 多單元符號只列一次（第一個單元）。
 */
function partsOf(c: SchConnectivity, design: Design, full: SchConnectivity): Part[] {
  const pinsOf = new Map<string, Pin[]>();
  for (const n of full.nets) for (const p of n.pins) (pinsOf.get(p.ref) ?? pinsOf.set(p.ref, []).get(p.ref)!).push({ number: p.number, net: n.name });
  const pageOf = effectivePages(design);
  const rootName = design.rootFile.replace(/^.*[\\/]/, '').replace(/\.kicad_sch$/, '');
  const ordered = c.components
    .map((k, i) => ({ k, i }))
    .sort((a, b) => compareNatural(pageOf.get(a.k.instancePath) ?? '', pageOf.get(b.k.instancePath) ?? '') || a.i - b.i);
  const seen = new Set<string>();
  const out: Part[] = [];
  for (const { k } of ordered) {
    if (seen.has(k.ref)) continue;
    seen.add(k.ref);
    const pins = (pinsOf.get(k.ref) ?? []).slice().sort((a, b) => compareNatural(a.number, b.number));
    // 路徑不含根原理圖的 uuid：根圖上的符號是 `/<符號>`，子圖上是 `/<圖紙>/…/<符號>`
    const sheets = k.instancePath.split('/').filter(Boolean).slice(1);
    const path = `/${[...sheets, k.uuid ?? ''].join('/')}`;
    out.push({ ref: k.ref, value: k.value, footprint: k.footprint, path, room: k.sheetPath === '/' ? rootName : (k.sheetPath.split('/').filter(Boolean).pop() ?? ''), pins, tolerance: k.properties.get('Tolerance') ?? '' });
  }
  return out;
}

/**
 * 元件取「輸出到電路板」的符號；網路取含 `on_board no` 符號腳位的完整連線（kicad-cli 的 PADS、CADSTAR 網路清單會列出它們，
 * 元件清單與 Allegro 不會）。
 */
function load(design: Design): { parts: Part[]; full: SchConnectivity } {
  const base = designConnectivity(design);
  const full = designConnectivity(design, { includeOffBoard: true });
  return { parts: partsOf(base, design, full), full };
}

const now = (): string => new Date().toISOString().slice(0, 19);

// ───────────── OrcadPCB2 ─────────────

export function orcadPcb2(design: Design, opts: NetlistFormatOptions = {}): string {
  const { parts } = load(design);
  const out = [`( { EESchema Netlist Version 1.1 created  ${opts.date ?? now()} }`];
  for (const p of parts) {
    out.push(` ( ${p.path} ${footprintName(p)}  ${p.ref} ${p.value === '' ? '~' : underscored(p.value)}`);
    for (const pin of p.pins) out.push(`  ( ${pin.number.padStart(4)} ${pin.net === '' ? '?' : pin.net} )`);
    out.push(' )');
  }
  out.push(')', '*');
  return out.join('\n') + '\n';
}

// ───────────── CADSTAR ─────────────

export function cadstar(design: Design, opts: NetlistFormatOptions = {}): string {
  const { parts, full } = load(design);
  const out = ['.HEA', `.TIM ${opts.date ?? now()}`, '.APP "Eeschema 10.0.8"', '.TYP FULL', ''];
  for (const p of parts) out.push(`.ADD_COM     ${p.ref}     "${underscored(p.value)}"     "${p.footprint === '' ? '$noname' : p.footprint}"`);
  out.push('', '');
  for (const net of netsOf(full, 2)) {
    net.pins.forEach((pin, i) => out.push(i === 0 ? `.ADD_TER   ${pin.ref}   ${pin.number}     "${net.name}"` : i === 1 ? `.TER       ${pin.ref}   ${pin.number}` : `            ${pin.ref}   ${pin.number}`));
    out.push('');
  }
  out.push('.END');
  return out.join('\n') + '\n';
}

interface NetNodes {
  name: string;
  pins: { ref: string; number: string }[];
}

/** 名稱排序（位元組）；`onlyRefs` 給定時只留下這些元件的腳位。各網路內依元件、腳號（字串比對）排序；沒有名稱或腳數不足 `min` 的不列。 */
function netsOf(full: SchConnectivity, min: number, onlyRefs?: Set<string>): NetNodes[] {
  return full.nets
    .map((n) => ({ name: n.name, pins: n.pins.filter((p) => !onlyRefs || onlyRefs.has(p.ref)).map((p) => ({ ref: p.ref, number: p.number })) }))
    .filter((n) => n.name !== '' && n.pins.length >= min)
    .sort((a, b) => byteCompare(a.name, b.name))
    .map((n) => ({ name: n.name, pins: n.pins.sort((a, b) => byteCompare(a.ref, b.ref) || byteCompare(a.number, b.number)) }));
}

// ───────────── PADS ─────────────

export function pads(design: Design, _opts: NetlistFormatOptions = {}): string {
  const { parts, full } = load(design);
  const out = ['*PADS-PCB*', '*PART*'];
  // 沒有封裝時寫值
  for (const p of parts) out.push(`${p.ref.padEnd(16)} ${p.footprint === '' ? underscored(p.value) : underscored(p.footprint)}`);
  out.push('', '*NET*');
  for (const net of netsOf(full, 2)) {
    out.push(`*SIGNAL* ${net.name}`);
    // 每個節點後面接空白；第一行滿 7 個、之後每行滿 6 個就換行，整個網路結束再補一個換行
    let line = '';
    net.pins.forEach((p, i) => {
      line += `${p.ref}.${p.number}${i > 0 && i % 6 === 0 ? '\n' : ' '}`;
    });
    out.push(`${line}`);
  }
  out.push('*END*');
  return out.join('\n') + '\n';
}

// ───────────── Allegro ─────────────

export function allegro(design: Design, opts: NetlistFormatOptions = {}): string {
  const loaded = load(design);
  // 沒有任何腳位的元件（安裝孔、標誌）不列
  const parts = loaded.parts.filter((p) => p.pins.length > 0);
  const out = ['(NETLIST)', `(Source: ${opts.source ?? ''})`, `(Date: ${opts.date ?? now()})`, '$PACKAGES'];
  // 先依（值、封裝、公差）分組並排序，再用小寫化後的 `<值>_<封裝>` 當名稱；名稱撞到時留下先出現的那一組。
  // 已知差異：kicad-cli 在 kit-dev-coldfire、One-Air-Max、CM5_MINIMA_3 上還會漏掉一些名稱相同的元件，規則沒弄清楚（見 D12A-81）。
  const groups = new Map<string, { value: string; footprint: string; tol: string; refs: string[] }>();
  for (const p of parts) {
    const gk = `${p.value}\u0000${p.footprint}\u0000${p.tolerance}`;
    (groups.get(gk) ?? groups.set(gk, { value: p.value, footprint: p.footprint, tol: p.tolerance, refs: [] }).get(gk)!).refs.push(p.ref);
  }
  const pkgs = new Map<string, { value: string; tol: string; refs: string[] }>();
  for (const [, g] of [...groups].sort((a, b) => byteCompare(a[0], b[0]))) {
    const key = allegroName([g.value, g.footprint].filter((x) => x !== '').join('_'));
    if (!pkgs.has(key)) pkgs.set(key, { value: g.value, tol: g.tol, refs: g.refs });
  }
  for (const [key, v] of [...pkgs].sort((a, b) => byteCompare(a[0], b[0]))) {
    const tol = v.tol === '' ? '' : ` ! '${allegroText(v.tol)}'`;
    out.push(`! '${key}' ! '${allegroText(v.value)}'${tol} ; ${v.refs.sort(compareNatural).join(',\n\t')}`);
  }
  const rooms = new Map<string, string[]>();
  for (const p of parts) (rooms.get(allegroRoom(p.room)) ?? rooms.set(allegroRoom(p.room), []).get(allegroRoom(p.room))!).push(p.ref);
  {
    out.push('$A_PROPERTIES');
    for (const [room, refs] of [...rooms].sort((a, b) => byteCompare(a[0], b[0]))) out.push(`'ROOM' '${room}' ; ${refs.sort(compareNatural).join(',\n\t')}`);
  }
  out.push('$NETS');
  // 網路依大寫名稱排序，節點依元件、腳號的數字順序排序
  for (const net of netsOf(loaded.full, 1, new Set(parts.map((p) => p.ref)))) {
    const pins = net.pins.slice().sort((a, b) => compareNatural(a.ref, b.ref) || comparePin(a.number, b.number));
    out.push(`${allegroNet(net.name)}; ${pins.map((p) => `${p.ref}.${p.number}`).join(',\n\t')}`);
  }
  out.push('$END');
  return out.join('\n') + '\n';
}

/** ROOM 名稱：不是字母、數字、底線、減號的字元換成底線（`buspci.sch` → `buspci_sch`）。 */
const allegroRoom = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_');

/** 值與公差欄位：`µ`（U+00B5、U+03BC）寫成 `u`，其他非 ASCII 的每個位元組寫成 `?`。 */
function allegroText(s: string): string {
  return [...utf8.encode(s.replace(/[\u00b5\u03bc]/g, 'u'))].map((b) => (b < 128 ? String.fromCharCode(b) : '?')).join('');
}

/** 封裝名稱：小寫，位元組不是字母數字的換成底線（`µ` 是兩個位元組所以變成兩個底線）。 */
function allegroName(s: string): string {
  return [...utf8.encode(s.toLowerCase())].map((b) => (/[a-z0-9]/.test(String.fromCharCode(b)) && b < 128 ? String.fromCharCode(b) : b === 0x2d ? '-' : '_')).join('');
}

function allegroNet(name: string): string {
  const up = name.toUpperCase();
  return /^[A-Z0-9_/]+$/.test(up) ? up : `'${up}'`;
}
