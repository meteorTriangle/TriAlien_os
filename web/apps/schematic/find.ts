// KiCad 的 Find（Ctrl+F）、Find and Replace（Ctrl+Alt+F）、Find Next／Previous（F3／Shift+F3）。
// 對話框的欄位與位置照 KiCad 10.0.8（kicad10/dialogs/find/）；非強制回應，開著時仍可操作畫布。
import type { SList, SchematicDoc } from '@webos/eda-core';
import { replaceHits, searchDesign, type Design, type SchEditor, type SearchHit, type SearchOptions } from '@webos/sch-tools';
import { h } from '../../src/dom';

export interface FindSettings {
  query: string;
  replacement: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
  pins: boolean;
  hidden: boolean;
  currentSheet: boolean;
  selectionOnly: boolean;
  replaceRefs: boolean;
}

export const defaultFindSettings = (): FindSettings => ({ query: '', replacement: '', matchCase: false, wholeWord: false, regex: false, pins: false, hidden: false, currentSheet: false, selectionOnly: false, replaceRefs: false });

export interface FindHost {
  design(): Design;
  currentSheet(): number;
  selection(): SList[];
  jump(hit: SearchHit): void;
  editorOfDoc(doc: SchematicDoc): SchEditor;
  /** 取代之後（重畫、更新修改狀態）。 */
  edited(): void;
  message(text: string): void;
}

const sameHit = (a: SearchHit, b: SearchHit): boolean => a.node === b.node && a.sheet.instancePath === b.sheet.instancePath && a.kind === b.kind && a.fieldName === b.fieldName;

export class Finder {
  readonly settings = defaultFindSettings();
  private last?: SearchHit;
  private lastIndex = -1;
  private wrapped = false;
  /** 「Search the current selection only」的範圍：找到的項目會變成選取，所以要先記下來。 */
  private scope?: ReadonlySet<SList>;

  constructor(private host: FindHost) {}

  captureSelection(): void {
    this.scope = new Set(this.host.selection());
    this.reset();
  }

  reset(): void {
    this.last = undefined;
    this.lastIndex = -1;
    this.wrapped = false;
  }

  options(): SearchOptions {
    const s = this.settings;
    return {
      query: s.query,
      regex: s.regex,
      caseSensitive: s.matchCase,
      wholeWord: s.wholeWord,
      pins: s.pins,
      includeHidden: s.hidden,
      sheetIndex: s.currentSheet ? this.host.currentSheet() : undefined,
      only: s.selectionOnly ? this.scope : undefined,
    };
  }

  hits(): SearchHit[] {
    return searchDesign(this.host.design(), this.options()).sort((a, b) => a.sheet.index - b.sheet.index);
  }

  /** 跳到下一個／上一個符合項目；到底時先提示，再按一次才繞回（KiCad 相同）。 */
  step(dir: 1 | -1): SearchHit | undefined {
    const hits = this.hits();
    if (!hits.length) {
      this.reset();
      this.host.message(this.settings.query ? `找不到「${this.settings.query}」` : '沒有搜尋字串');
      return undefined;
    }
    const at = this.last ? hits.findIndex((x) => sameHit(x, this.last!)) : -1;
    let next: number;
    if (at >= 0) next = at + dir;
    else if (this.lastIndex >= 0) next = dir > 0 ? this.lastIndex : this.lastIndex - 1; // 上一個項目取代後不再符合
    else {
      const here = hits.findIndex((x) => x.sheet.index >= this.host.currentSheet());
      next = dir > 0 ? Math.max(0, here) : hits.length - 1;
    }
    if (next < 0 || next >= hits.length) {
      if (!this.wrapped) {
        this.wrapped = true;
        this.host.message(dir > 0 ? 'Reached end of schematic. Find again to wrap around to the beginning.' : 'Reached beginning of schematic. Find again to wrap around to the end.');
        return undefined;
      }
      next = dir > 0 ? 0 : hits.length - 1;
    }
    this.wrapped = false;
    this.last = hits[next]!;
    this.lastIndex = next;
    this.host.jump(this.last);
    this.host.message(`${next + 1} / ${hits.length}`);
    return this.last;
  }

  private replaceable(hits: readonly SearchHit[]): SearchHit[] {
    return hits.filter((x) => x.kind !== 'pin' && (x.kind !== 'reference' || this.settings.replaceRefs));
  }

  private apply(hits: SearchHit[]): number {
    const n = replaceHits(hits, this.options(), this.settings.replacement, (d) => this.host.editorOfDoc(d));
    if (n) this.host.edited();
    return n;
  }

  /** 取代目前找到的項目，再找下一個。 */
  replace(): number {
    const cur = this.last && this.hits().find((x) => sameHit(x, this.last!));
    const n = cur ? this.apply(this.replaceable([cur])) : 0;
    this.step(1);
    return n;
  }

  replaceAll(): number {
    const n = this.apply(this.replaceable(this.hits()));
    this.reset();
    this.host.message(`已取代 ${n} 處`);
    return n;
  }
}

export interface FindDialogOptions {
  finder: Finder;
  replace: boolean;
  showSearchPanel(): void;
  onClose(): void;
}

let openDialog: { close(): void } | undefined;

export function openFindDialog(o: FindDialogOptions): { close(): void } {
  openDialog?.close();
  const s = o.finder.settings;
  const title = o.replace ? 'Find and Replace' : 'Find';
  const status = h('span', { class: 'muted' }, '');
  const input = (value: string, set: (v: string) => void) => {
    const i = h('input', { type: 'text', value, spellcheck: 'false', autocomplete: 'off' });
    i.addEventListener('input', () => {
      set(i.value);
      o.finder.reset();
      sync();
    });
    return i;
  };
  const check = (label: string, key: keyof FindSettings, wide = false, disabled = false) => {
    const box = h('input', { type: 'checkbox', 'data-find': key, disabled });
    box.checked = s[key] === true;
    box.addEventListener('change', () => {
      (s as unknown as Record<string, boolean>)[key] = box.checked;
      if (key === 'selectionOnly' && box.checked) o.finder.captureSelection();
      o.finder.reset();
    });
    return h('label', { class: wide ? 'wide' : '', title: disabled ? '尚未支援' : '' }, box, ` ${label}`);
  };
  const query = input(s.query, (v) => (s.query = v));
  query.name = 'query';
  const rep = input(s.replacement, (v) => (s.replacement = v));
  rep.name = 'replacement';
  const button = (label: string, run: () => void) => {
    const b = h('button', { type: 'button' }, label);
    b.addEventListener('click', run);
    return b;
  };
  const find = button('Find', () => void o.finder.step(1));
  const replaceOne = button('Replace', () => void o.finder.replace());
  const replaceAll = button('Replace All', () => void o.finder.replaceAll());
  const sync = () => {
    replaceOne.disabled = replaceAll.disabled = !s.query;
  };
  const link = h('button', { type: 'button', class: 'kui-find-link' }, 'Show search panel (Ctrl+G)');
  const dlg = h(
    'dialog',
    { class: 'kui-dialog kui-find', 'aria-label': title },
    h('div', { class: 'kui-dialog-title' }, title),
    h(
      'div',
      { class: 'kui-find-body' },
      h(
        'div',
        {},
        h('div', { class: 'kui-find-fields' }, h('span', {}, 'Search for:'), query, ...(o.replace ? [h('span', {}, 'Replace with:'), rep] : [])),
        h(
          'div',
          { class: 'kui-find-checks' },
          check('Match case', 'matchCase'),
          check('Whole words only', 'wholeWord'),
          check('Regular Expression', 'regex'),
          check('Search pin names and numbers', 'pins'),
          h('span', {}),
          h('label', { title: '尚未支援' }, h('input', { type: 'checkbox', disabled: true }), ' Search net names'),
          check('Include hidden fields', 'hidden', true),
          check('Search the current sheet only', 'currentSheet', true),
          check('Search the current selection only', 'selectionOnly', true),
          ...(o.replace ? [check('Replace matches in reference designators', 'replaceRefs', true)] : []),
        ),
      ),
      h('div', { class: 'kui-find-buttons' }, find, ...(o.replace ? [replaceOne, replaceAll] : []), button('Close', () => close())),
      h('div', { class: 'kui-find-foot' }, status, link),
    ),
  );
  const close = () => {
    if (openDialog !== handle) return;
    openDialog = undefined;
    dlg.remove();
    o.onClose();
  };
  const handle = { close };
  openDialog = handle;
  link.addEventListener('click', () => {
    close();
    o.showSearchPanel();
  });
  dlg.addEventListener('keydown', (ev) => {
    // 對話框內的按鍵不能觸發編輯器的快捷鍵
    if (ev.key !== 'F3') ev.stopPropagation();
    if (ev.key === 'Escape') {
      ev.preventDefault();
      close();
    } else if (ev.key === 'Enter' && ev.target instanceof HTMLInputElement) {
      ev.preventDefault();
      o.finder.step(ev.shiftKey ? -1 : 1);
    }
  });
  if (s.selectionOnly) o.finder.captureSelection();
  sync();
  document.body.append(dlg);
  dlg.show();
  query.focus();
  query.select();
  return handle;
}
