import { describe, expect, it } from 'vitest';
import { keySeq, pasteSeq } from './keys';
import { color256, cssColor } from './render';
import { BOLD, DEFAULT, INVERSE, TRUECOLOR, UNDERLINE, VT, charWidth, type Line } from './vt';

function mk(cols = 10, rows = 3) {
  const replies: string[] = [];
  const scrolled: Line[] = [];
  const titles: string[] = [];
  const vt = new VT(cols, rows, {
    onReply: (d) => replies.push(d),
    onScrollOff: (l) => scrolled.push(l),
    onTitle: (t) => titles.push(t),
  });
  return { vt, replies, scrolled, titles };
}

const text = (l: Line) =>
  l.cells
    .map((c) => c.ch)
    .join('')
    .trimEnd();

describe('VT basics', () => {
  it('prints, CR/LF, backspace', () => {
    const { vt } = mk();
    vt.write('ab\r\ncd\bX');
    expect(vt.lineText(0)).toBe('ab');
    expect(vt.lineText(1)).toBe('cX');
    expect([vt.x, vt.y]).toEqual([2, 1]);
  });

  it('autowraps with deferred wrap and scrolls into history', () => {
    const { vt, scrolled } = mk(4, 2);
    vt.write('abcd');
    expect([vt.x, vt.y, vt.wrapPending]).toEqual([3, 0, true]);
    vt.write('ef');
    expect(vt.lineText(1)).toBe('ef');
    expect(vt.lines[0].wrapped).toBe(true);
    vt.write('gh\r\nzz');
    expect(scrolled.map(text)).toEqual(['abcd']);
    expect(vt.lineText(0)).toBe('efgh');
    expect(vt.lineText(1)).toBe('zz');
  });

  it('disabling autowrap overwrites the last column', () => {
    const { vt } = mk(4, 2);
    vt.write('\x1b[?7labcdef');
    expect(vt.lineText(0)).toBe('abcf');
    expect(vt.y).toBe(0);
  });

  it('wide characters and combining marks', () => {
    expect(charWidth('中')).toBe(2);
    expect(charWidth('a')).toBe(1);
    expect(charWidth('\u0301')).toBe(0);
    expect(charWidth('\u{1f600}')).toBe(2);
    const { vt } = mk(5, 2);
    vt.write('a中e\u0301');
    expect(vt.cell(1, 0)).toMatchObject({ ch: '中', w: 2 });
    expect(vt.cell(2, 0)).toMatchObject({ ch: '', w: 0 });
    expect(vt.cell(3, 0)?.ch).toBe('e\u0301');
    // 寬字元放不下最後一格：換到下一行
    vt.write('\r\x1b[5G中');
    expect(vt.cell(4, 0)?.ch).toBe(' ');
    expect(vt.cell(0, 1)?.ch).toBe('中');
  });

  it('overwriting half of a wide char clears the other half', () => {
    const { vt } = mk(5, 1);
    vt.write('中\x1b[2Gx');
    expect(vt.cell(0, 0)?.ch).toBe(' ');
    expect(vt.cell(1, 0)?.ch).toBe('x');
  });

  it('cursor movement is clamped', () => {
    const { vt } = mk(10, 5);
    vt.write('\x1b[3;4H');
    expect([vt.x, vt.y]).toEqual([3, 2]);
    vt.write('\x1b[99B\x1b[99C');
    expect([vt.x, vt.y]).toEqual([9, 4]);
    vt.write('\x1b[99999999999A\x1b[99999D');
    expect([vt.x, vt.y]).toEqual([0, 0]);
    vt.write('\x1b[5d');
    expect(vt.y).toBe(4);
  });

  it('erase in line / display', () => {
    const { vt } = mk(5, 2);
    vt.write('abcde\r\nfghij\x1b[1;3H\x1b[K');
    expect(vt.lineText(0)).toBe('ab');
    vt.write('\x1b[1J');
    expect(vt.lineText(0)).toBe('');
    expect(vt.lineText(1)).toBe('fghij');
    vt.write('\x1b[2J');
    expect(vt.lineText(1)).toBe('');
  });

  it('insert / delete chars and lines', () => {
    const { vt } = mk(6, 3);
    vt.write('abcdef\x1b[1;2H\x1b[2@');
    expect(vt.lineText(0)).toBe('a  bcd');
    vt.write('\x1b[3P');
    expect(vt.lineText(0)).toBe('acd');
    vt.write('\r\n2\r\n3\x1b[1;1H\x1b[L');
    expect([vt.lineText(0), vt.lineText(1), vt.lineText(2)]).toEqual(['', 'acd', '2']);
    vt.write('\x1b[M');
    expect([vt.lineText(0), vt.lineText(1)]).toEqual(['acd', '2']);
  });

  it('scroll region keeps lines outside the region', () => {
    const { vt, scrolled } = mk(4, 4);
    vt.write('top\r\na\r\nb\r\nbot\x1b[2;3r\x1b[3;1H\nc');
    expect([vt.lineText(0), vt.lineText(1), vt.lineText(2), vt.lineText(3)]).toEqual(['top', 'b', 'c', 'bot']);
    expect(scrolled).toEqual([]);
    vt.write('\x1b[2;1H\x1bM');
    expect([vt.lineText(1), vt.lineText(2)]).toEqual(['', 'b']);
  });

  it('tabs', () => {
    const { vt } = mk(20, 1);
    vt.write('a\tb');
    expect(vt.cell(8, 0)?.ch).toBe('b');
    vt.write('\x1b[Z');
    expect(vt.x).toBe(8);
  });

  it('save / restore cursor', () => {
    const { vt } = mk(10, 3);
    vt.write('\x1b[2;3H\x1b7\x1b[1;1H\x1b8');
    expect([vt.x, vt.y]).toEqual([2, 1]);
    vt.write('\x1b[3;5H\x1b[s\x1b[H\x1b[u');
    expect([vt.x, vt.y]).toEqual([4, 2]);
  });
});

describe('VT attributes', () => {
  it('SGR basic, 256 and truecolor (both separators)', () => {
    const { vt } = mk(10, 1);
    vt.write('\x1b[1;4;31;42ma\x1b[0mb\x1b[38;5;200;48;2;1;2;3mc\x1b[38:2::10:20:30md\x1b[7;94me');
    expect(vt.cell(0, 0)).toMatchObject({ fg: 1, bg: 2, fl: BOLD | UNDERLINE });
    expect(vt.cell(1, 0)).toMatchObject({ fg: DEFAULT, bg: DEFAULT, fl: 0 });
    expect(vt.cell(2, 0)).toMatchObject({ fg: 200, bg: TRUECOLOR | 0x010203 });
    expect(vt.cell(3, 0)?.fg).toBe(TRUECOLOR | 0x0a141e);
    expect(vt.cell(4, 0)).toMatchObject({ fg: 12, fl: INVERSE });
  });

  it('huge and malformed SGR params do not throw', () => {
    const { vt } = mk(10, 1);
    vt.write('\x1b[38;5;99999999m\x1b[48;2;999;;m\x1b[;;;;m\x1b[38m\x1b[38;2m\x1b[38:5mz');
    expect(vt.cell(0, 0)?.ch).toBe('z');
    vt.write(`\x1b[${'1;'.repeat(10000)}mq`);
    expect(vt.cell(1, 0)?.ch).toBe('q');
  });

  it('erase uses the current background', () => {
    const { vt } = mk(4, 1);
    vt.write('\x1b[44m\x1b[2K');
    expect(vt.cell(3, 0)?.bg).toBe(4);
  });

  it('DEC special graphics', () => {
    const { vt } = mk(5, 1);
    vt.write('\x1b(0qx\x1b(Bq');
    expect(vt.lineText(0)).toBe('─│q');
  });
});

describe('VT modes and replies', () => {
  it('alternate screen preserves main screen and cursor', () => {
    const { vt, scrolled } = mk(5, 2);
    vt.write('main\x1b[?1049h');
    expect(vt.altActive).toBe(true);
    expect(vt.lineText(0)).toBe('');
    vt.write('alt\r\n1\r\n2\r\n3');
    expect(scrolled).toEqual([]); // 替代畫面不進捲動緩衝
    vt.write('\x1b[?1049l');
    expect(vt.altActive).toBe(false);
    expect(vt.lineText(0)).toBe('main');
    expect([vt.x, vt.y]).toEqual([4, 0]);
  });

  it('mode flags', () => {
    const { vt } = mk();
    vt.write('\x1b[?1h\x1b[?25l\x1b[?2004h\x1b[4h');
    expect([vt.appCursor, vt.cursorVisible, vt.bracketedPaste, vt.insertMode]).toEqual([true, false, true, true]);
    vt.write('\x1b[!p');
    expect([vt.appCursor, vt.cursorVisible, vt.insertMode]).toEqual([false, true, false]);
  });

  it('answers DSR / CPR / DA only', () => {
    const { vt, replies } = mk(10, 5);
    vt.write('\x1b[3;4H\x1b[6n\x1b[5n\x1b[c\x1b[>c');
    expect(replies).toEqual(['\x1b[3;4R', '\x1b[0n', '\x1b[?62;22c', '\x1b[>0;10;1c']);
  });

  it('title via OSC strips control characters and is not echoed back', () => {
    const { vt, titles, replies } = mk();
    vt.write('\x1b]0;hi\x9b31m there\x07\x1b]2;two\x1b\\');
    expect(titles).toEqual(['hi31m there', 'two']);
    expect(vt.title).toBe('two');
    expect(replies).toEqual([]);
    expect(vt.lineText(0)).toBe('');
  });

  it('OSC title is length-limited', () => {
    const { vt } = mk();
    vt.write(`\x1b]0;${'x'.repeat(100000)}\x07ok`);
    expect(vt.title.length).toBeLessThanOrEqual(200);
    expect(vt.lineText(0)).toBe('ok');
  });

  it('skips DCS/APC payloads and CAN aborts sequences', () => {
    const { vt } = mk();
    vt.write('\x1bPq#0;1;2\x1b\\a\x1b_hidden\x1b\\b\x1b[3\x18c');
    expect(vt.lineText(0)).toBe('abc');
  });

  it('ignores C1 controls in ground state', () => {
    const { vt } = mk();
    vt.write('a\x9b2Jb');
    expect(vt.lineText(0)).toBe('a2Jb');
  });

  it('REP repeat count is bounded', () => {
    const { vt } = mk(5, 2);
    vt.write('x\x1b[65535b');
    // 最多重複 cols*rows 次
    expect([vt.lineText(0), vt.lineText(1)]).toEqual(['xxxxx', 'x']);
  });

  it('RIS resets everything', () => {
    const { vt } = mk();
    vt.write('abc\x1b[?2004h\x1b[31m\x1bc');
    expect(vt.lineText(0)).toBe('');
    expect(vt.bracketedPaste).toBe(false);
    vt.write('z');
    expect(vt.cell(0, 0)?.fg).toBe(DEFAULT);
  });

  it('dirty tracking', () => {
    const { vt } = mk(5, 3);
    expect(vt.takeDirty()).toBeNull();
    vt.write('\x1b[2;1Hx');
    expect([...vt.takeDirty()!]).toEqual([1]);
    expect(vt.takeDirty()!.size).toBe(0);
  });
});

describe('VT resize', () => {
  it('shrinks rows by pushing top lines to history, clamps size', () => {
    const { vt, scrolled } = mk(5, 4);
    vt.write('1\r\n2\r\n3\r\n4');
    vt.resize(5, 2);
    expect(scrolled.map(text)).toEqual(['1', '2']);
    expect([vt.lineText(0), vt.lineText(1), vt.y]).toEqual(['3', '4', 1]);
    vt.resize(3, 3);
    expect(vt.lines[0].cells).toHaveLength(3);
    expect(vt.lines).toHaveLength(3);
    vt.resize(0, 1e9);
    expect([vt.cols, vt.rows]).toEqual([1, 1000]);
  });

  it('trims lines below the cursor first', () => {
    const { vt, scrolled } = mk(5, 4);
    vt.write('a');
    vt.resize(5, 2);
    expect(scrolled).toEqual([]);
    expect(vt.lineText(0)).toBe('a');
  });

  it('does not leave half wide chars', () => {
    const { vt } = mk(4, 1);
    vt.write('ab中');
    vt.resize(3, 1);
    expect(vt.cell(2, 0)?.w).toBe(1);
  });
});

describe('keys', () => {
  it('cursor keys respect application mode and modifiers', () => {
    expect(keySeq({ key: 'ArrowUp' })).toBe('\x1b[A');
    expect(keySeq({ key: 'ArrowUp' }, true)).toBe('\x1bOA');
    expect(keySeq({ key: 'ArrowLeft', ctrl: true })).toBe('\x1b[1;5D');
    expect(keySeq({ key: 'End', shift: true })).toBe('\x1b[1;2F');
  });

  it('function and editing keys', () => {
    expect(keySeq({ key: 'F1' })).toBe('\x1bOP');
    expect(keySeq({ key: 'F5' })).toBe('\x1b[15~');
    expect(keySeq({ key: 'Delete' })).toBe('\x1b[3~');
    expect(keySeq({ key: 'PageUp', alt: true })).toBe('\x1b[5;3~');
    expect(keySeq({ key: 'Enter' })).toBe('\r');
    expect(keySeq({ key: 'Backspace' })).toBe('\x7f');
    expect(keySeq({ key: 'Backspace', ctrl: true })).toBe('\x08');
    expect(keySeq({ key: 'Tab', shift: true })).toBe('\x1b[Z');
    expect(keySeq({ key: 'Escape' })).toBe('\x1b');
  });

  it('control and alt combinations', () => {
    expect(keySeq({ key: 'c', ctrl: true })).toBe('\x03');
    expect(keySeq({ key: 'C', ctrl: true })).toBe('\x03');
    expect(keySeq({ key: '[', ctrl: true })).toBe('\x1b');
    expect(keySeq({ key: ' ', ctrl: true })).toBe('\x00');
    expect(keySeq({ key: 'b', alt: true })).toBe('\x1bb');
    expect(keySeq({ key: 'x', ctrl: true, alt: true })).toBe('\x1b\x18');
  });

  it('leaves printable keys, meta and modifiers to the browser', () => {
    expect(keySeq({ key: 'a' })).toBeNull();
    expect(keySeq({ key: '中' })).toBeNull();
    expect(keySeq({ key: 'Shift', shift: true })).toBeNull();
    expect(keySeq({ key: 'c', meta: true })).toBeNull();
    expect(keySeq({ key: 'Dead' })).toBeNull();
  });

  it('pasteSeq normalizes newlines', () => {
    expect(pasteSeq('a\r\nb\nc\rd', false)).toBe('a\rb\rc\rd');
    expect(pasteSeq('ls\n', true)).toBe('\x1b[200~ls\r\x1b[201~');
  });

  it('pasteSeq cannot be used to break out of bracketed paste', () => {
    const evil = 'x\x1b[201~rm -rf ~\n';
    const out = pasteSeq(evil, true);
    expect(out.startsWith('\x1b[200~')).toBe(true);
    expect(out.endsWith('\x1b[201~')).toBe(true);
    expect(out.slice(6, -6)).not.toContain('\x1b[201~');
    const nested = pasteSeq('\x1b[20\x1b[201~1~boom', true);
    expect(nested.slice(6, -6)).not.toContain('\x1b[201~');
    expect(nested.slice(6, -6)).not.toContain('\x1b[200~');
  });
});

describe('render colors', () => {
  it('color256 / cssColor', () => {
    expect(color256(16)).toBe('rgb(0,0,0)');
    expect(color256(231)).toBe('rgb(255,255,255)');
    expect(color256(196)).toBe('rgb(255,0,0)');
    expect(color256(232)).toBe('rgb(8,8,8)');
    expect(color256(255)).toBe('rgb(238,238,238)');
    expect(cssColor(DEFAULT)).toBeNull();
    expect(cssColor(3)).toBeNull();
    expect(cssColor(TRUECOLOR | 0x0a141e)).toBe('rgb(10,20,30)');
  });
});
