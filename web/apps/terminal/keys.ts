// 鍵盤事件 → 送給終端機的位元組序列（xterm 慣例）。

export interface KeyInput {
  key: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
}

const CURSOR: Record<string, string> = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F' };
const TILDE: Record<string, number> = { Insert: 2, Delete: 3, PageUp: 5, PageDown: 6, F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24 };
const SS3: Record<string, string> = { F1: 'P', F2: 'Q', F3: 'R', F4: 'S' };
const CTRL_PUNCT: Record<string, string> = { '@': '\x00', ' ': '\x00', '2': '\x00', '[': '\x1b', '3': '\x1b', '\\': '\x1c', '4': '\x1c', ']': '\x1d', '5': '\x1d', '^': '\x1e', '6': '\x1e', _: '\x1f', '-': '\x1f', '/': '\x1f', '7': '\x1f', '?': '\x7f', '8': '\x7f' };

/** 回傳要送出的序列；null 表示交給瀏覽器（一般文字由 input 事件處理，以支援輸入法）。 */
export function keySeq(k: KeyInput, appCursor = false): string | null {
  if (k.meta) return null;
  const mod = 1 + (k.shift ? 1 : 0) + (k.alt ? 2 : 0) + (k.ctrl ? 4 : 0);
  const esc = k.alt ? '\x1b' : '';

  const cur = CURSOR[k.key];
  if (cur) {
    if (mod > 1) return `\x1b[1;${mod}${cur}`;
    return appCursor ? `\x1bO${cur}` : `\x1b[${cur}`;
  }
  const t = TILDE[k.key];
  if (t !== undefined) return mod > 1 ? `\x1b[${t};${mod}~` : `\x1b[${t}~`;
  const s = SS3[k.key];
  if (s) return mod > 1 ? `\x1b[1;${mod}${s}` : `\x1bO${s}`;

  switch (k.key) {
    case 'Enter':
      return esc + '\r';
    case 'Backspace':
      return esc + (k.ctrl ? '\x08' : '\x7f');
    case 'Tab':
      return k.shift ? '\x1b[Z' : esc + '\t';
    case 'Escape':
      return esc + '\x1b';
  }

  if ([...k.key].length !== 1) return null; // 其他功能鍵（Shift、CapsLock…）
  if (k.ctrl) {
    const c = k.key;
    if (/^[a-z]$/i.test(c)) return esc + String.fromCharCode(c.toUpperCase().charCodeAt(0) - 64);
    const p = CTRL_PUNCT[c];
    if (p !== undefined) return esc + p;
    return null;
  }
  if (k.alt) return '\x1b' + k.key;
  return null;
}

/** 貼上：換行統一成 CR；開啟 bracketed paste 時包起來，並移除內容中可能提早結束貼上的序列。 */
export function pasteSeq(text: string, bracketed: boolean): string {
  const t = text.replace(/\r\n?|\n/g, '\r');
  if (!bracketed) return t;
  // 重複移除，避免 "\x1b[20\x1b[201~1~" 這類移除一次後又組成結束序列的內容
  let body = t;
  for (let prev = ''; prev !== body; ) {
    prev = body;
    body = body.replace(/\x1b\[20[01]~/g, '');
  }
  return `\x1b[200~${body}\x1b[201~`;
}
