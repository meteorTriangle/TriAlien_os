import { readFileSync, readdirSync, statSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { renderInlineLine, renderSideRows, textNodes, type LineCtx } from './views/diffpane';
import { Toasts, btn, refChips } from './widgets';
import { FakeEl, findAll, installFakeDom, tagsIn } from './testdom';
import type { DiffLine } from './types';
import { wordDiff } from './diff';

const EVIL = '<img src=x onerror=alert(1)>';
const SCRIPT = '<script>window.__xss=1</script>';

beforeAll(() => installFakeDom());

const lc = (over: Partial<LineCtx> = {}): LineCtx => ({ stageable: true, selected: new Set(), keyOf: () => '0:0', words: () => undefined, onSelect: () => {}, ...over });

describe('XSS：repo 的內容一律以文字顯示', () => {
  it('diff 行（inline）：內容與檔名中的 HTML 不會變成元素', () => {
    const l: DiffLine = { t: 'add', n: 1, text: `${EVIL} ${SCRIPT}` };
    const el = renderInlineLine(l, lc()) as unknown as FakeEl;
    expect(el.textContent).toContain(EVIL);
    expect(el.textContent).toContain(SCRIPT);
    const tags = tagsIn(el);
    expect(tags.has('img')).toBe(false);
    expect(tags.has('script')).toBe(false);
  });

  it('diff 行（並排）與字詞標示', () => {
    const del: DiffLine = { t: 'del', o: 1, text: `a ${EVIL} b` };
    const add: DiffLine = { t: 'add', n: 1, text: `a ${EVIL} c` };
    const wd = wordDiff(del.text, add.text);
    const rows = renderSideRows([del, add], lc({ words: (x) => (x === del ? wd?.old : wd?.new) })) as unknown as FakeEl[];
    const all = rows.map((r) => r.textContent).join('');
    expect(all).toContain(EVIL);
    for (const r of rows) {
      expect(tagsIn(r).has('img')).toBe(false);
    }
    expect(findAll(rows[0], (e) => e.className === 'w').length).toBeGreaterThan(0);
  });

  it('textNodes 只產生文字節點與 span', () => {
    const nodes = textNodes(EVIL, [{ text: EVIL, changed: true }]);
    const holder = new FakeEl('div');
    holder.append(...(nodes as (FakeEl | string)[]));
    expect(holder.textContent).toBe(EVIL);
    expect(tagsIn(holder)).toEqual(new Set(['div', 'span']));
  });

  it('ref 標籤（分支／標籤名稱）、按鈕文字、toast', () => {
    const chips = refChips([{ name: `v1${EVIL}`, type: 'tag' }]) as unknown as FakeEl;
    expect(chips.textContent).toBe(`v1${EVIL}`);
    expect(tagsIn(chips).has('img')).toBe(false);
    const b = btn(EVIL, () => {}) as unknown as FakeEl;
    expect(b.textContent).toBe(EVIL);
    const t = new Toasts();
    t.show(`錯誤 ${EVIL}`, 'error');
    expect((t.el as unknown as FakeEl).textContent).toContain(EVIL);
    expect(tagsIn(t.el as unknown as FakeEl).has('img')).toBe(false);
  });

  it('假 DOM 確實會擋下 innerHTML（確認測試有效）', () => {
    const e = new FakeEl('div');
    expect(() => {
      e.innerHTML = EVIL;
    }).toThrow();
  });
});

describe('原始碼檢查：不得使用會解析 HTML 或執行字串的 API', () => {
  const root = new URL('.', import.meta.url).pathname;
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = `${dir}${name}`;
      if (statSync(p).isDirectory()) {
        if (name !== 'mock') walk(`${p}/`);
      } else if (/\.(ts|html|css)$/.test(name) && !/\.test\.ts$/.test(name) && name !== 'testdom.ts') files.push(p);
    }
  };
  walk(root);

  it('有掃到檔案', () => expect(files.length).toBeGreaterThan(15));

  it.each([
    ['innerHTML', /\binnerHTML\b/],
    ['outerHTML', /\bouterHTML\b/],
    ['insertAdjacentHTML', /insertAdjacentHTML/],
    ['document.write', /document\.write/],
    ['eval(', /\beval\s*\(/],
    ['new Function', /new\s+Function\b/],
    ['setTimeout 字串', /set(?:Timeout|Interval)\s*\(\s*['"`]/],
    ['srcdoc', /\bsrcdoc\b/],
    ['javascript: URL', /javascript:/i],
    ['inline style 屬性', /setAttribute\(\s*['"]style['"]/],
    ['inline on* 屬性', /\son(?:click|error|load)=["']/],
  ])('沒有 %s', (_name, re) => {
    const hits = files.filter((f) => re.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('index.html 沒有 inline script／style', () => {
    const html = readFileSync(`${root}index.html`, 'utf8');
    expect(/<script(?![^>]*\bsrc=)/i.test(html)).toBe(false);
    expect(/<style/i.test(html)).toBe(false);
    expect(/\sstyle=/i.test(html)).toBe(false);
  });
});
