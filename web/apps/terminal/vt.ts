// 精簡的 VT100／xterm 終端機模擬器（純邏輯，不碰 DOM）。
// 支援：C0 控制字元、ESC／CSI／OSC 序列、SGR（16／256／24-bit 色）、捲動區域、替代畫面、
// 插入模式、自動換行、DEC 線條字元集、寬字元（CJK／emoji）與合成字元、DSR／DA 回應。

export const BOLD = 1;
export const DIM = 2;
export const ITALIC = 4;
export const UNDERLINE = 8;
export const INVERSE = 16;
export const STRIKE = 32;
export const HIDDEN = 64;

/** 顏色：-1 = 預設；0–255 = 調色盤；RGB = TRUECOLOR | 0xRRGGBB。 */
export const DEFAULT = -1;
export const TRUECOLOR = 0x1000000;

export interface Cell {
  ch: string; // 寬字元的第二格為空字串
  w: 0 | 1 | 2;
  fg: number;
  bg: number;
  fl: number;
}

export interface Line {
  cells: Cell[];
  wrapped: boolean; // 這一行因自動換行而延續到下一行
}

interface Attr {
  fg: number;
  bg: number;
  fl: number;
}

interface Saved {
  x: number;
  y: number;
  attr: Attr;
  origin: boolean;
  g0: string;
  g1: string;
  gl: number;
}

const MAX_PARAMS = 32;
const MAX_OSC = 4096;

const DEC_GRAPHICS: Record<string, string> = {
  '`': '◆', a: '▒', b: '␉', c: '␌', d: '␍', e: '␊', f: '°', g: '±', h: '␤', i: '␋', j: '┘', k: '┐', l: '┌', m: '└', n: '┼',
  o: '⎺', p: '⎻', q: '─', r: '⎼', s: '⎽', t: '├', u: '┤', v: '┴', w: '┬', x: '│', y: '≤', z: '≥', '{': 'π', '|': '≠', '}': '£', '~': '·',
};

const WIDE: [number, number][] = [
  [0x1100, 0x115f], [0x231a, 0x231b], [0x2329, 0x232a], [0x23e9, 0x23ec], [0x23f0, 0x23f0], [0x23f3, 0x23f3], [0x25fd, 0x25fe],
  [0x2614, 0x2615], [0x2648, 0x2653], [0x267f, 0x267f], [0x2693, 0x2693], [0x26a1, 0x26a1], [0x26aa, 0x26ab], [0x26bd, 0x26be],
  [0x26c4, 0x26c5], [0x26ce, 0x26ce], [0x26d4, 0x26d4], [0x26ea, 0x26ea], [0x26f2, 0x26f3], [0x26f5, 0x26f5], [0x26fa, 0x26fa],
  [0x26fd, 0x26fd], [0x2705, 0x2705], [0x270a, 0x270b], [0x2728, 0x2728], [0x274c, 0x274c], [0x274e, 0x274e], [0x2753, 0x2755],
  [0x2757, 0x2757], [0x2795, 0x2797], [0x27b0, 0x27b0], [0x27bf, 0x27bf], [0x2b1b, 0x2b1c], [0x2b50, 0x2b50], [0x2b55, 0x2b55],
  [0x2e80, 0x303e], [0x3041, 0x33ff], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xa000, 0xa4cf], [0xa960, 0xa97f], [0xac00, 0xd7a3],
  [0xf900, 0xfaff], [0xfe10, 0xfe19], [0xfe30, 0xfe6f], [0xff00, 0xff60], [0xffe0, 0xffe6], [0x16fe0, 0x18cff], [0x1b000, 0x1b2ff],
  [0x1f004, 0x1f004], [0x1f0cf, 0x1f0cf], [0x1f18e, 0x1f18e], [0x1f191, 0x1f19a], [0x1f200, 0x1f251], [0x1f300, 0x1f320],
  [0x1f32d, 0x1f335], [0x1f337, 0x1f37c], [0x1f37e, 0x1f393], [0x1f3a0, 0x1f3ca], [0x1f3cf, 0x1f3d3], [0x1f3e0, 0x1f3f0],
  [0x1f3f4, 0x1f3f4], [0x1f3f8, 0x1f43e], [0x1f440, 0x1f440], [0x1f442, 0x1f4fc], [0x1f4ff, 0x1f53d], [0x1f54b, 0x1f54e],
  [0x1f550, 0x1f567], [0x1f57a, 0x1f57a], [0x1f595, 0x1f596], [0x1f5a4, 0x1f5a4], [0x1f5fb, 0x1f64f], [0x1f680, 0x1f6c5],
  [0x1f6cc, 0x1f6cc], [0x1f6d0, 0x1f6d2], [0x1f6d5, 0x1f6d7], [0x1f6eb, 0x1f6ec], [0x1f6f4, 0x1f6fc], [0x1f7e0, 0x1f7eb],
  [0x1f90c, 0x1f93a], [0x1f93c, 0x1f945], [0x1f947, 0x1f9ff], [0x1fa70, 0x1faff], [0x20000, 0x2fffd], [0x30000, 0x3fffd],
];

const COMBINING = /^[\p{Mn}\p{Me}\u200b-\u200f\u2060-\u2064\ufe00-\ufe0f]$/u;

/** 字元在終端機中佔的格數：0（合成字元）、1 或 2（東亞全形、emoji）。 */
export function charWidth(ch: string): 0 | 1 | 2 {
  const cp = ch.codePointAt(0)!;
  if (cp < 0x300) return 1;
  if (COMBINING.test(ch)) return 0;
  let lo = 0;
  let hi = WIDE.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cp < WIDE[mid][0]) hi = mid - 1;
    else if (cp > WIDE[mid][1]) lo = mid + 1;
    else return 2;
  }
  return 1;
}

const blank = (a: Attr): Cell => ({ ch: ' ', w: 1, fg: DEFAULT, bg: a.bg, fl: 0 });
const newLine = (cols: number, a: Attr): Line => ({ cells: Array.from({ length: cols }, () => blank(a)), wrapped: false });
const defaultAttr = (): Attr => ({ fg: DEFAULT, bg: DEFAULT, fl: 0 });

type State = 'ground' | 'esc' | 'escInter' | 'csi' | 'osc' | 'string' | 'stringEsc' | 'oscEsc';

export interface VTOptions {
  /** 主畫面最上面一行被捲出畫面時呼叫（用於捲動緩衝）。 */
  onScrollOff?: (line: Line) => void;
  /** 需要回應主機的資料（DSR、DA）。 */
  onReply?: (data: string) => void;
  onTitle?: (title: string) => void;
  onBell?: () => void;
  /** ED 3：清除捲動緩衝。 */
  onClearScrollback?: () => void;
}

export class VT {
  cols: number;
  rows: number;
  x = 0;
  y = 0;
  title = '';
  appCursor = false;
  appKeypad = false;
  cursorVisible = true;
  bracketedPaste = false;
  autowrap = true;
  insertMode = false;
  originMode = false;
  altActive = false;

  private main: Line[];
  private alt: Line[];
  private attr: Attr = defaultAttr();
  private pendingWrap = false;
  private top = 0;
  private bottom: number;
  private tabs = new Set<number>();
  private g0 = 'B';
  private g1 = 'B';
  private gl = 0;
  private saved: Saved | null = null;
  private savedMain: Saved | null = null;
  private lastChar = '';

  private state: State = 'ground';
  private params = '';
  private inter = '';
  private osc = '';

  private dirtyRows = new Set<number>();
  private allDirty = true;

  constructor(
    cols: number,
    rows: number,
    private opts: VTOptions = {},
  ) {
    this.cols = Math.max(1, cols);
    this.rows = Math.max(1, rows);
    this.bottom = this.rows - 1;
    this.main = this.blankScreen();
    this.alt = this.blankScreen();
    this.resetTabs();
  }

  /** 目前顯示的畫面（主畫面或替代畫面）。 */
  get lines(): readonly Line[] {
    return this.altActive ? this.alt : this.main;
  }

  get wrapPending(): boolean {
    return this.pendingWrap;
  }

  /** 取出需要重繪的行；回傳 null 表示全部重繪。 */
  takeDirty(): Set<number> | null {
    const all = this.allDirty;
    const d = this.dirtyRows;
    this.allDirty = false;
    this.dirtyRows = new Set();
    return all ? null : d;
  }

  /** 方便測試：某一行的文字（去掉結尾空白）。 */
  lineText(y: number): string {
    return (this.lines[y]?.cells ?? [])
      .map((c) => c.ch)
      .join('')
      .replace(/\s+$/, '');
  }

  cell(x: number, y: number): Cell | undefined {
    return this.lines[y]?.cells[x];
  }

  // ---- 輸入 ----

  write(data: string) {
    for (const ch of data) this.feed(ch);
  }

  private feed(ch: string) {
    const c = ch.codePointAt(0)!;
    // 任何狀態下：CAN／SUB 取消序列；ESC 開始新序列（字串狀態另外處理 ST）
    if (c === 0x18 || c === 0x1a) {
      this.state = 'ground';
      return;
    }
    switch (this.state) {
      case 'ground':
        if (c < 0x20 || c === 0x7f) this.control(c);
        else if (c < 0x80 || c > 0x9f) this.print(ch); // C1 控制字元忽略
        return;
      case 'esc':
        this.escape(ch, c);
        return;
      case 'escInter':
        if (c >= 0x20 && c <= 0x2f) {
          this.inter += ch;
          return;
        }
        if (c === 0x1b) {
          this.toEsc();
          return;
        }
        if (c < 0x20) {
          this.control(c);
          return;
        }
        this.escDispatch(ch);
        this.state = 'ground';
        return;
      case 'csi':
        if (c === 0x1b) {
          this.toEsc();
          return;
        }
        if (c < 0x20) {
          this.control(c);
          return;
        }
        if (c >= 0x30 && c <= 0x3f) {
          if (this.params.length < 256) this.params += ch;
          return;
        }
        if (c >= 0x20 && c <= 0x2f) {
          this.inter += ch;
          return;
        }
        if (c >= 0x40 && c <= 0x7e) this.csi(ch);
        this.state = 'ground';
        return;
      case 'osc':
        if (c === 0x07) {
          this.oscDispatch();
          this.state = 'ground';
        } else if (c === 0x1b) {
          this.state = 'oscEsc';
        } else if (this.osc.length < MAX_OSC) {
          this.osc += ch;
        }
        return;
      case 'oscEsc':
        this.oscDispatch();
        if (ch === '\\') {
          this.state = 'ground';
        } else {
          this.toEsc();
          this.feed(ch);
        }
        return;
      case 'string': // DCS／APC／PM／SOS：略過直到 ST
        if (c === 0x1b) this.state = 'stringEsc';
        return;
      case 'stringEsc':
        this.state = ch === '\\' ? 'ground' : 'string';
        return;
    }
  }

  private toEsc() {
    this.state = 'esc';
    this.params = '';
    this.inter = '';
  }

  private control(c: number) {
    switch (c) {
      case 0x07:
        this.opts.onBell?.();
        break;
      case 0x08: // BS
        this.pendingWrap = false;
        if (this.x > 0) this.x--;
        break;
      case 0x09: // HT
        this.tab(1);
        break;
      case 0x0a: // LF、VT、FF
      case 0x0b:
      case 0x0c:
        this.pendingWrap = false;
        this.index();
        break;
      case 0x0d: // CR
        this.pendingWrap = false;
        this.x = 0;
        break;
      case 0x0e: // SO
        this.gl = 1;
        break;
      case 0x0f: // SI
        this.gl = 0;
        break;
      case 0x1b:
        this.toEsc();
        break;
    }
  }

  private escape(ch: string, c: number) {
    if (c < 0x20) {
      if (c === 0x1b) this.toEsc();
      else this.control(c);
      return;
    }
    this.state = 'ground';
    switch (ch) {
      case '[':
        this.state = 'csi';
        this.params = '';
        this.inter = '';
        return;
      case ']':
        this.state = 'osc';
        this.osc = '';
        return;
      case 'P':
      case '_':
      case '^':
      case 'X':
        this.state = 'string';
        return;
    }
    if (c >= 0x20 && c <= 0x2f) {
      this.inter = ch;
      this.state = 'escInter';
      return;
    }
    this.escDispatch(ch);
  }

  private escDispatch(ch: string) {
    if (this.inter === '(' || this.inter === ')') {
      if (this.inter === '(') this.g0 = ch;
      else this.g1 = ch;
      this.inter = '';
      return;
    }
    if (this.inter === '#') {
      if (ch === '8') this.decaln();
      this.inter = '';
      return;
    }
    if (this.inter) {
      this.inter = '';
      return; // 其他（例如 ESC % G）忽略
    }
    switch (ch) {
      case '7':
        this.saveCursor();
        break;
      case '8':
        this.restoreCursor();
        break;
      case 'D':
        this.pendingWrap = false;
        this.index();
        break;
      case 'E':
        this.pendingWrap = false;
        this.x = 0;
        this.index();
        break;
      case 'M':
        this.pendingWrap = false;
        this.reverseIndex();
        break;
      case 'H':
        this.tabs.add(this.x);
        break;
      case 'c':
        this.reset();
        break;
      case '=':
        this.appKeypad = true;
        break;
      case '>':
        this.appKeypad = false;
        break;
    }
  }

  // ---- 輸出字元 ----

  private print(ch: string) {
    if (this.gl === 0 ? this.g0 === '0' : this.g1 === '0') ch = DEC_GRAPHICS[ch] ?? ch;
    const w = charWidth(ch);
    if (w === 0) {
      this.combine(ch);
      return;
    }
    if (this.pendingWrap && this.autowrap) {
      this.wrapLine();
    }
    if (w === 2 && this.x === this.cols - 1) {
      if (this.cols < 2) return;
      if (this.autowrap) {
        this.put(this.x, blank(this.attr));
        this.wrapLine();
      } else {
        this.x--;
      }
    }
    if (this.insertMode) this.insertCells(w);
    const line = this.lines[this.y];
    const a = this.attr;
    this.clearWide(this.x);
    if (w === 2) this.clearWide(this.x + 1);
    line.cells[this.x] = { ch, w, fg: a.fg, bg: a.bg, fl: a.fl };
    if (w === 2) line.cells[this.x + 1] = { ch: '', w: 0, fg: a.fg, bg: a.bg, fl: a.fl };
    this.dirtyRows.add(this.y);
    this.lastChar = ch;
    this.x += w;
    if (this.x >= this.cols) {
      this.x = this.cols - 1;
      this.pendingWrap = this.autowrap;
    } else {
      this.pendingWrap = false;
    }
  }

  private wrapLine() {
    (this.lines[this.y] as Line).wrapped = true;
    this.x = 0;
    this.pendingWrap = false;
    this.index();
  }

  /** 合成字元附加到前一格。 */
  private combine(ch: string) {
    let x = this.pendingWrap ? this.x : this.x - 1;
    const line = this.lines[this.y];
    if (x < 0) return;
    if (line.cells[x].w === 0 && x > 0) x--;
    if (line.cells[x].ch.length < 16) line.cells[x].ch += ch;
    this.dirtyRows.add(this.y);
  }

  /** 覆寫寬字元的一半時，把另一半清成空白。 */
  private clearWide(x: number) {
    const cells = this.lines[this.y].cells;
    const c = cells[x];
    if (!c) return;
    if (c.w === 0 && x > 0 && cells[x - 1].w === 2) cells[x - 1] = { ...blank(this.attr), bg: cells[x - 1].bg };
    if (c.w === 2 && x + 1 < this.cols) cells[x + 1] = { ...blank(this.attr), bg: cells[x + 1].bg };
  }

  private put(x: number, c: Cell) {
    this.lines[this.y].cells[x] = c;
    this.dirtyRows.add(this.y);
  }

  // ---- 捲動 ----

  private index() {
    if (this.y === this.bottom) this.scrollUp(1);
    else if (this.y < this.rows - 1) this.y++;
  }

  private reverseIndex() {
    if (this.y === this.top) this.scrollDown(1);
    else if (this.y > 0) this.y--;
  }

  private scrollUp(n: number, top = this.top, bottom = this.bottom) {
    n = Math.min(n, bottom - top + 1);
    const buf = this.altActive ? this.alt : this.main;
    const removed = buf.splice(top, n);
    if (top === 0 && !this.altActive) for (const l of removed) this.opts.onScrollOff?.(l);
    buf.splice(bottom - n + 1, 0, ...Array.from({ length: n }, () => newLine(this.cols, this.attr)));
    this.markRange(top, bottom);
  }

  private scrollDown(n: number, top = this.top, bottom = this.bottom) {
    n = Math.min(n, bottom - top + 1);
    const buf = this.altActive ? this.alt : this.main;
    buf.splice(bottom - n + 1, n);
    buf.splice(top, 0, ...Array.from({ length: n }, () => newLine(this.cols, this.attr)));
    this.markRange(top, bottom);
  }

  private markRange(a: number, b: number) {
    for (let i = a; i <= b; i++) this.dirtyRows.add(i);
  }

  // ---- CSI ----

  private csi(final: string) {
    let prefix = '';
    let raw = this.params;
    if (raw && '<=>?'.includes(raw[0])) {
      prefix = raw[0];
      raw = raw.slice(1);
    }
    const ps = raw === '' ? [] : raw.split(';', MAX_PARAMS).map((s) => (/^\d+/.test(s) ? Math.min(parseInt(s, 10), 65535) : 0));
    const p = (i: number, def = 1) => (ps[i] ? ps[i] : def); // 0 或省略 = 預設值
    const inter = this.inter;

    if (prefix === '?' && (final === 'h' || final === 'l')) {
      for (const m of ps) this.decMode(m, final === 'h');
      return;
    }
    if (prefix === '>' && final === 'c') {
      this.opts.onReply?.('\x1b[>0;10;1c');
      return;
    }
    if (prefix || (inter && !(inter === '!' && final === 'p'))) return; // 其他私有序列（游標樣式、modifyOtherKeys 等）忽略

    switch (final) {
      case '@':
        this.insertCells(p(0));
        break;
      case 'A':
        this.moveTo(this.x, Math.max(this.y < this.top ? 0 : this.top, this.y - p(0)));
        break;
      case 'B':
      case 'e':
        this.moveTo(this.x, Math.min(this.y > this.bottom ? this.rows - 1 : this.bottom, this.y + p(0)));
        break;
      case 'C':
      case 'a':
        this.moveTo(this.x + p(0), this.y);
        break;
      case 'D':
        this.moveTo(this.x - p(0), this.y);
        break;
      case 'E':
        this.moveTo(0, Math.min(this.bottom, this.y + p(0)));
        break;
      case 'F':
        this.moveTo(0, Math.max(this.top, this.y - p(0)));
        break;
      case 'G':
      case '`':
        this.moveTo(p(0) - 1, this.y);
        break;
      case 'H':
      case 'f':
        this.cup(p(0), p(1));
        break;
      case 'I':
        this.tab(p(0));
        break;
      case 'J':
        this.eraseDisplay(ps[0] ?? 0);
        break;
      case 'K':
        this.eraseLine(ps[0] ?? 0);
        break;
      case 'L':
        if (this.y >= this.top && this.y <= this.bottom) {
          this.scrollDown(p(0), this.y, this.bottom);
          this.x = 0;
        }
        break;
      case 'M':
        if (this.y >= this.top && this.y <= this.bottom) {
          this.scrollUpNoHistory(p(0), this.y, this.bottom);
          this.x = 0;
        }
        break;
      case 'P':
        this.deleteCells(p(0));
        break;
      case 'S':
        this.scrollUpNoHistory(p(0), this.top, this.bottom);
        break;
      case 'T':
        this.scrollDown(p(0));
        break;
      case 'X':
        this.eraseCells(this.x, Math.min(this.cols, this.x + p(0)));
        break;
      case 'Z':
        this.tab(-p(0));
        break;
      case 'b':
        if (this.lastChar) for (let i = Math.min(p(0), this.cols * this.rows); i > 0; i--) this.print(this.lastChar);
        break;
      case 'c':
        if (!ps[0]) this.opts.onReply?.('\x1b[?62;22c');
        break;
      case 'd':
        this.cup(p(0), 1, true);
        break;
      case 'g':
        if ((ps[0] ?? 0) === 0) this.tabs.delete(this.x);
        else if (ps[0] === 3) this.tabs.clear();
        break;
      case 'h':
      case 'l':
        if (ps.includes(4)) this.insertMode = final === 'h';
        break;
      case 'm':
        this.sgr(raw);
        break;
      case 'n':
        if (ps[0] === 5) this.opts.onReply?.('\x1b[0n');
        else if (ps[0] === 6) this.opts.onReply?.(`\x1b[${this.y - (this.originMode ? this.top : 0) + 1};${this.x + 1}R`);
        break;
      case 'p': // DECSTR（CSI ! p）
        if (inter === '!') this.softReset();
        break;
      case 'r': {
        const t = p(0) - 1;
        const b = Math.min(p(1, this.rows), this.rows) - 1;
        if (t < b) {
          this.top = t;
          this.bottom = b;
          this.cup(1, 1);
        }
        break;
      }
      case 's':
        this.saveCursor();
        break;
      case 'u':
        this.restoreCursor();
        break;
    }
  }

  /** 刪除行／SU：被移出的行不放入捲動緩衝（只有真正捲出畫面頂端的行才放）。 */
  private scrollUpNoHistory(n: number, top: number, bottom: number) {
    const cb = this.opts.onScrollOff;
    this.opts.onScrollOff = undefined;
    this.scrollUp(n, top, bottom);
    this.opts.onScrollOff = cb;
  }

  private moveTo(x: number, y: number) {
    this.pendingWrap = false;
    this.x = Math.max(0, Math.min(this.cols - 1, x));
    this.y = Math.max(0, Math.min(this.rows - 1, y));
  }

  /** 1 起算的列／行；原點模式時相對於捲動區域。keepX：只改列（VPA）。 */
  private cup(row: number, col: number, keepX = false) {
    const y = this.originMode ? Math.min(this.top + row - 1, this.bottom) : row - 1;
    this.moveTo(keepX ? this.x : col - 1, y);
  }

  private tab(n: number) {
    this.pendingWrap = false;
    if (n > 0) {
      for (; n > 0; n--) {
        let x = this.x + 1;
        while (x < this.cols - 1 && !this.tabs.has(x)) x++;
        this.x = Math.min(x, this.cols - 1);
      }
    } else {
      for (; n < 0; n++) {
        let x = this.x - 1;
        while (x > 0 && !this.tabs.has(x)) x--;
        this.x = Math.max(0, x);
      }
    }
  }

  private eraseCells(from: number, to: number, y = this.y) {
    const cells = this.lines[y].cells;
    if (from > 0 && cells[from]?.w === 0) from--; // 不留下半個寬字元
    if (to < this.cols && cells[to]?.w === 0) to++;
    for (let i = Math.max(0, from); i < Math.min(this.cols, to); i++) cells[i] = blank(this.attr);
    this.dirtyRows.add(y);
  }

  private eraseLine(mode: number) {
    this.pendingWrap = false;
    if (mode === 0) this.eraseCells(this.x, this.cols);
    else if (mode === 1) this.eraseCells(0, this.x + 1);
    else if (mode === 2) this.eraseCells(0, this.cols);
    if (mode === 0 || mode === 2) (this.lines[this.y] as Line).wrapped = false;
  }

  private eraseDisplay(mode: number) {
    this.pendingWrap = false;
    if (mode === 0) {
      this.eraseLine(0);
      for (let y = this.y + 1; y < this.rows; y++) this.eraseCells(0, this.cols, y);
    } else if (mode === 1) {
      for (let y = 0; y < this.y; y++) this.eraseCells(0, this.cols, y);
      this.eraseLine(1);
    } else if (mode === 2) {
      for (let y = 0; y < this.rows; y++) {
        this.eraseCells(0, this.cols, y);
        (this.lines[y] as Line).wrapped = false;
      }
    } else if (mode === 3) {
      this.opts.onClearScrollback?.();
    }
  }

  private insertCells(n: number) {
    const cells = this.lines[this.y].cells;
    n = Math.min(n, this.cols - this.x);
    this.clearWide(this.x);
    cells.splice(this.x, 0, ...Array.from({ length: n }, () => blank(this.attr)));
    cells.length = this.cols;
    if (cells[this.cols - 1].w === 2) cells[this.cols - 1] = blank(this.attr);
    this.dirtyRows.add(this.y);
  }

  private deleteCells(n: number) {
    const cells = this.lines[this.y].cells;
    n = Math.min(n, this.cols - this.x);
    this.clearWide(this.x);
    if (this.x + n < this.cols && cells[this.x + n].w === 0) cells[this.x + n] = blank(this.attr);
    cells.splice(this.x, n);
    while (cells.length < this.cols) cells.push(blank(this.attr));
    this.pendingWrap = false;
    this.dirtyRows.add(this.y);
  }

  private decMode(m: number, on: boolean) {
    switch (m) {
      case 1:
        this.appCursor = on;
        break;
      case 6:
        this.originMode = on;
        this.cup(1, 1);
        break;
      case 7:
        this.autowrap = on;
        if (!on) this.pendingWrap = false;
        break;
      case 25:
        this.cursorVisible = on;
        this.dirtyRows.add(this.y);
        break;
      case 47:
      case 1047:
        this.switchScreen(on, false);
        break;
      case 1048:
        if (on) this.saveCursor();
        else this.restoreCursor();
        break;
      case 1049:
        this.switchScreen(on, true);
        break;
      case 2004:
        this.bracketedPaste = on;
        break;
    }
  }

  private switchScreen(alt: boolean, saveCursor: boolean) {
    if (alt === this.altActive) return;
    if (alt) {
      if (saveCursor) this.savedMain = this.snapshot();
      this.alt = this.blankScreen();
      this.altActive = true;
    } else {
      this.altActive = false;
      if (saveCursor && this.savedMain) this.applySaved(this.savedMain);
    }
    this.pendingWrap = false;
    this.allDirty = true;
  }

  private snapshot(): Saved {
    return { x: this.x, y: this.y, attr: { ...this.attr }, origin: this.originMode, g0: this.g0, g1: this.g1, gl: this.gl };
  }

  private applySaved(s: Saved) {
    this.x = Math.min(s.x, this.cols - 1);
    this.y = Math.min(s.y, this.rows - 1);
    this.attr = { ...s.attr };
    this.originMode = s.origin;
    this.g0 = s.g0;
    this.g1 = s.g1;
    this.gl = s.gl;
    this.pendingWrap = false;
  }

  private saveCursor() {
    this.saved = this.snapshot();
  }

  private restoreCursor() {
    if (this.saved) this.applySaved(this.saved);
    else this.moveTo(0, 0);
  }

  // ---- SGR ----

  private sgr(raw: string) {
    const items = raw === '' ? [''] : raw.split(';', MAX_PARAMS);
    const num = (s: string | undefined) => (s && /^\d+$/.test(s) ? Math.min(parseInt(s, 10), 65535) : 0);
    const a = this.attr;
    for (let i = 0; i < items.length; i++) {
      const sub = items[i].split(':');
      const n = num(sub[0]);
      if (n === 38 || n === 48 || n === 58) {
        let color: number | null = null;
        if (sub.length > 1) {
          const mode = num(sub[1]);
          if (mode === 5) color = num(sub[2]) & 0xff;
          else if (mode === 2) {
            const rgb = sub.length >= 6 ? sub.slice(3, 6) : sub.slice(2, 5);
            color = TRUECOLOR | ((num(rgb[0]) & 0xff) << 16) | ((num(rgb[1]) & 0xff) << 8) | (num(rgb[2]) & 0xff);
          }
        } else {
          const mode = num(items[i + 1]);
          if (mode === 5) {
            color = num(items[i + 2]) & 0xff;
            i += 2;
          } else if (mode === 2) {
            color = TRUECOLOR | ((num(items[i + 2]) & 0xff) << 16) | ((num(items[i + 3]) & 0xff) << 8) | (num(items[i + 4]) & 0xff);
            i += 4;
          } else {
            i += 1;
          }
        }
        if (color !== null && n === 38) a.fg = color;
        if (color !== null && n === 48) a.bg = color;
        continue;
      }
      switch (true) {
        case n === 0:
          a.fg = DEFAULT;
          a.bg = DEFAULT;
          a.fl = 0;
          break;
        case n === 1:
          a.fl |= BOLD;
          break;
        case n === 2:
          a.fl |= DIM;
          break;
        case n === 3:
          a.fl |= ITALIC;
          break;
        case n === 4:
          if (sub[1] === '0') a.fl &= ~UNDERLINE;
          else a.fl |= UNDERLINE;
          break;
        case n === 7:
          a.fl |= INVERSE;
          break;
        case n === 8:
          a.fl |= HIDDEN;
          break;
        case n === 9:
          a.fl |= STRIKE;
          break;
        case n === 21:
          a.fl |= UNDERLINE;
          break;
        case n === 22:
          a.fl &= ~(BOLD | DIM);
          break;
        case n === 23:
          a.fl &= ~ITALIC;
          break;
        case n === 24:
          a.fl &= ~UNDERLINE;
          break;
        case n === 27:
          a.fl &= ~INVERSE;
          break;
        case n === 28:
          a.fl &= ~HIDDEN;
          break;
        case n === 29:
          a.fl &= ~STRIKE;
          break;
        case n >= 30 && n <= 37:
          a.fg = n - 30;
          break;
        case n === 39:
          a.fg = DEFAULT;
          break;
        case n >= 40 && n <= 47:
          a.bg = n - 40;
          break;
        case n === 49:
          a.bg = DEFAULT;
          break;
        case n >= 90 && n <= 97:
          a.fg = n - 90 + 8;
          break;
        case n >= 100 && n <= 107:
          a.bg = n - 100 + 8;
          break;
      }
    }
  }

  private oscDispatch() {
    const i = this.osc.indexOf(';');
    const code = i < 0 ? this.osc : this.osc.slice(0, i);
    if ((code === '0' || code === '2') && i >= 0) {
      // 去掉控制字元，避免標題中出現奇怪的東西
      this.title = this.osc.slice(i + 1).replace(/[\x00-\x1f\x7f-\x9f]/g, '').slice(0, 200);
      this.opts.onTitle?.(this.title);
    }
    this.osc = '';
  }

  // ---- 重設與尺寸 ----

  private blankScreen(): Line[] {
    return Array.from({ length: this.rows }, () => newLine(this.cols, defaultAttr()));
  }

  private resetTabs() {
    this.tabs.clear();
    for (let x = 8; x < this.cols; x += 8) this.tabs.add(x);
  }

  private decaln() {
    for (const l of this.lines) for (let x = 0; x < this.cols; x++) l.cells[x] = { ch: 'E', w: 1, fg: DEFAULT, bg: DEFAULT, fl: 0 };
    this.allDirty = true;
  }

  private softReset() {
    this.attr = defaultAttr();
    this.insertMode = false;
    this.originMode = false;
    this.autowrap = true;
    this.appCursor = false;
    this.appKeypad = false;
    this.cursorVisible = true;
    this.top = 0;
    this.bottom = this.rows - 1;
    this.g0 = this.g1 = 'B';
    this.gl = 0;
    this.saved = null;
    this.pendingWrap = false;
  }

  /** RIS：完全重設（不清除捲動緩衝）。 */
  reset() {
    this.softReset();
    this.altActive = false;
    this.bracketedPaste = false;
    this.main = this.blankScreen();
    this.alt = this.blankScreen();
    this.x = this.y = 0;
    this.title = '';
    this.savedMain = null;
    this.lastChar = '';
    this.state = 'ground';
    this.resetTabs();
    this.allDirty = true;
  }

  /** 改變尺寸（不重新排版）。主畫面縮小時，游標上方的行會被推入捲動緩衝。 */
  resize(cols: number, rows: number) {
    cols = Math.max(1, Math.min(1000, Math.floor(cols)));
    rows = Math.max(1, Math.min(1000, Math.floor(rows)));
    if (cols === this.cols && rows === this.rows) return;
    const fitCols = (buf: Line[]) => {
      for (const l of buf) {
        if (l.cells.length > cols) {
          l.cells.length = cols;
          if (l.cells[cols - 1].w === 2) l.cells[cols - 1] = blank(defaultAttr());
        }
        while (l.cells.length < cols) l.cells.push(blank(defaultAttr()));
      }
    };
    const fitRows = (buf: Line[], isMain: boolean, cursorY: number): number => {
      // 先從底部移除游標下方的行，再從頂端移除（主畫面推入捲動緩衝）
      while (buf.length > rows && buf.length - 1 > cursorY) buf.pop();
      while (buf.length > rows) {
        const l = buf.shift()!;
        if (isMain) this.opts.onScrollOff?.(l);
        cursorY--;
      }
      while (buf.length < rows) buf.push(newLine(cols, defaultAttr()));
      return Math.max(0, cursorY);
    };
    this.cols = cols;
    fitCols(this.main);
    fitCols(this.alt);
    const y = fitRows(this.main, true, this.altActive ? this.savedMain?.y ?? this.y : this.y);
    const yAlt = fitRows(this.alt, false, this.y);
    this.rows = rows;
    if (this.altActive) {
      this.y = yAlt;
      if (this.savedMain) this.savedMain.y = Math.min(y, rows - 1);
    } else {
      this.y = y;
    }
    this.x = Math.min(this.x, cols - 1);
    this.y = Math.min(this.y, rows - 1);
    this.top = 0;
    this.bottom = rows - 1;
    this.pendingWrap = false;
    this.resetTabs();
    this.allDirty = true;
  }
}
