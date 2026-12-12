// Board Setup › Design Rules › Net Classes（15-G）。版面照 KiCad 10.0.8（rec-pcb19 vme-wren、rec-pcb21 netclass）：
// 上面「Netclasses」表（Name、Clearance、Track Width、Via Size、Via Hole、µVia Size、uVia Hole、DP Width、DP Gap…；
// Default 永遠在最後一列、灰底、不能刪也不能移動），下面 + ↑ ↓ 🗑、「Set color to transparent to use layer default color.」、
// Import colors from schematic；再下面「Netclass Assignments」（Pattern／Net Class）與右邊「Nets matching '…':」。
// .kicad_pro 的寫法（rec-pcb21 netclass）：net_settings.classes 第一個是 Default（priority 2147483647），其他照表的順序、
// priority 0、1、2…；新類別只寫有填的欄位加 name、pcb_color／schematic_color（透明）、priority、tuning_profile ""；
// 指派是 net_settings.netclass_patterns 的 {netclass, pattern}（新列的 Net Class 是 Default）。
// 表上 DP Gap 之後的欄（DP Via Gap、PCB Color、Tuning Profile）KiCad 要橫向捲動才看得到，沒有截到圖：欄名是推定。
// 類別改過時 net_settings.meta.version 寫成 5（KiCad 10 存的版本；第 4 版重開時 KiCad 會清掉 tuning_profile）。
import { TableGrid, kdLabel, type GridColumn } from '@webos/kicad-ui';
import { h } from '../../src/dom';
import { lenText, objAt, parseLen, type BsCtx, type BsPage } from './bs-common';

const NS = 'net_settings';
const TRANSPARENT = 'rgba(0, 0, 0, 0.000)';
const DEFAULT_PRIORITY = 2147483647;

/** 表的長度欄：標題、.kicad_pro 的鍵。 */
const LEN_COLS: readonly (readonly [string, string])[] = [
  ['Clearance', 'clearance'],
  ['Track Width', 'track_width'],
  ['Via Size', 'via_diameter'],
  ['Via Hole', 'via_drill'],
  ['µVia Size', 'microvia_diameter'],
  ['uVia Hole', 'microvia_drill'],
  ['DP Width', 'diff_pair_width'],
  ['DP Gap', 'diff_pair_gap'],
  ['DP Via Gap', 'diff_pair_via_gap'],
];

/** 網路類別的萬用字元比對（* ? ；不分大小寫：推定）。 */
export function netPatternMatch(pattern: string, net: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  return re.test(net);
}

export function netClassesPage(ctx: BsCtx): BsPage {
  const { d } = ctx;
  const units = d.units();
  const ns = objAt(ctx.get(NS));
  const classes = (Array.isArray(ns.classes) ? ns.classes : []) as Record<string, unknown>[];
  const def = classes.find((c) => c.name === 'Default') ?? { name: 'Default', priority: DEFAULT_PRIORITY };
  // 表的順序：其他類別依 priority，Default 最後
  const others = classes.filter((c) => c !== def).sort((a, b) => Number(a.priority ?? 0) - Number(b.priority ?? 0));
  const ordered = [...others, def];
  // Tuning Profile 的選單：Tuning Profiles 頁打開過時跟著那裡（含還沒按 OK 的新設定檔），否則照專案
  const fromProject = ((objAt(ctx.get('tuning_profiles')).tuning_profiles_impedance_geometric ?? []) as Record<string, unknown>[]).map((p) => String(p.profile_name ?? p.name ?? '')).filter(Boolean);
  const profileNames = (): string[] => (ctx.shared.get('tuningProfileNames') as (() => string[]) | undefined)?.() ?? fromProject;
  const profiles = profileNames();
  const profChoices = ['', ...profiles];
  const cols: GridColumn[] = [
    { title: 'Name', width: '108px' },
    ...LEN_COLS.map(([t]) => ({ title: t, width: '108px' })),
    { title: 'PCB Color', width: '90px', kind: 'fixed' as const },
    { title: 'Tuning Profile', width: '120px', kind: 'choice' as const, choices: profChoices },
    { title: '', width: '0', kind: 'hidden' as const },
  ];
  const toRow = (c: Record<string, unknown>, i: number): string[] => [
    String(c.name ?? ''),
    ...LEN_COLS.map(([, k]) => (typeof c[k] === 'number' ? lenText(c[k] as number, units) : '')),
    c.pcb_color && c.pcb_color !== TRANSPARENT ? String(c.pcb_color) : '',
    String(c.tuning_profile ?? ''),
    String(i),
  ];
  // 表格建構時就會問 fixedCell（那時 grid 還沒有值）；之後看表格目前的列數（新增列時重畫在 onChange 之前）
  let gridRef: TableGrid | null = null;
  const isDefault = (row: number): boolean => row === (gridRef ? gridRef.rowCount : ordered.length) - 1;
  const grid: TableGrid = new TableGrid(d, cols, ordered.map(toRow), {
    buttons: ['add', 'up', 'down', 'delete'],
    cls: 'bs-netclasses',
    canDelete: (r) => !isDefault(r),
    fixedCell: (r, c) => isDefault(r) && c === 0,
    // 新列插在 Default 前面、名稱是空的（rec-pcb21 netclass：+ 之後直接打名字）；Default 不能移動，其他列也不能移到它下面
    newRow: () => ['', ...LEN_COLS.map(() => ''), '', '', '-1'],
    insertAt: (rows) => rows.length - 1,
    canMove: (from, to) => !isDefault(from) && !isDefault(to),
    onChange: () => {
      markDefault();
      // 指派表的 Net Class 選單跟著類別名稱變
      const now = names();
      if (now.join('\n') !== ncChoices.join('\n')) {
        ncChoices.splice(0, ncChoices.length, ...now);
        pGrid.refresh();
      }
    },
  });
  function names(): string[] {
    return grid.rows.map((r) => r[0] ?? '').filter(Boolean);
  }
  gridRef = grid;
  const markDefault = (): void => grid.el.querySelectorAll('.kd-frow:not(.kd-fhead)').forEach((r, i, all) => r.classList.toggle('bs-default-row', i === all.length - 1));
  markDefault();

  const patterns = (Array.isArray(ns.netclass_patterns) ? ns.netclass_patterns : []) as Record<string, unknown>[];
  const ncChoices = names();
  const matching = h('div', { class: 'bs-nets-matching' });
  const pGrid: TableGrid = new TableGrid(
    d,
    [
      { title: 'Pattern', width: '1fr' },
      { title: 'Net Class', width: '160px', kind: 'choice', choices: ncChoices },
    ],
    patterns.map((p) => [String(p.pattern ?? ''), String(p.netclass ?? 'Default')]),
    {
      buttons: ['add', 'delete'],
      cls: 'bs-nc-assign',
      newRow: () => ['', 'Default'],
      onSelect: (r) => showMatches(r),
      onChange: () => showMatches(pGrid.selected),
    },
  );
  const showMatches = (r: number): void => {
    const pat = r >= 0 ? (pGrid.rows[r]?.[0] ?? '') : '';
    if (!pat) {
      matching.replaceChildren();
      return;
    }
    const nets = ctx.netNames.filter((n) => netPatternMatch(pat, n));
    matching.replaceChildren(h('div', { class: 'bs-nm-title' }, `Nets matching '${pat}':`), ...nets.map((n) => h('div', {}, n)));
  };
  const importBtn = h('button', { type: 'button', class: 'kd-btn', disabled: true, title: '尚未支援：從原理圖匯入顏色' }, 'Import colors from schematic');
  const foot = h('div', { class: 'bs-nc-foot' }, h('span', { class: 'bs-note' }, 'Set color to transparent to use layer default color.'), importBtn);
  grid.el.querySelector('.kd-fbar')?.append(h('span', { class: 'kd-fbar-fill' }), foot);

  return {
    el: h(
      'div',
      { class: 'bs-page bs-fill bs-netclass-page' },
      h('div', { class: 'bs-nc-top' }, kdLabel('Netclasses'), grid.el),
      h('div', { class: 'bs-nc-bottom' }, kdLabel('Netclass Assignments'), h('div', { class: 'bs-nc-assign-row' }, pGrid.el, matching)),
    ),
    shown() {
      const now = ['', ...profileNames()];
      if (now.join('\n') !== profChoices.join('\n')) {
        profChoices.splice(0, profChoices.length, ...now);
        grid.refresh();
      }
    },
    apply() {
      const rows = grid.rows;
      const seen = new Set<string>();
      const out: Record<string, unknown>[] = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]!;
        const name = (r[0] ?? '').trim();
        if (!name) return 'Netclass must have a name.';
        if (seen.has(name)) return `Netclass name '${name}' already in use.`;
        seen.add(name);
        const src = Number(r[cols.length - 1]);
        const base: Record<string, unknown> = src >= 0 && ordered[src] ? { ...ordered[src] } : { pcb_color: TRANSPARENT, schematic_color: TRANSPARENT, tuning_profile: '' };
        base.name = name;
        LEN_COLS.forEach(([, k], j) => {
          const t = (r[j + 1] ?? '').trim();
          if (!t) {
            if (i === rows.length - 1) return; // Default 的格子不能空：保留原值
            delete base[k];
            return;
          }
          const v = parseLen(t, units);
          if (v !== null) base[k] = Math.round(v * 1e6) / 1e6;
        });
        base.tuning_profile = r[LEN_COLS.length + 2] ?? '';
        base.priority = i === rows.length - 1 ? DEFAULT_PRIORITY : i;
        out.push(base);
      }
      const def2 = out.pop()!;
      const classesOut = [def2, ...out];
      // 原本的順序與內容沒變就不寫（避免只是打開頁面就改到檔案）
      if (JSON.stringify(classesOut) !== JSON.stringify(classes)) {
        ctx.set(`${NS}.classes`, classesOut);
        // KiCad 10 存的 net_settings 是第 5 版；第 4 版的檔案重開時 KiCad 會清掉 tuning_profile（rec-pcb80）
        if (Number(objAt(ns.meta).version ?? 0) < 5) ctx.set(`${NS}.meta.version`, 5);
      }
      const pats = pGrid.rows.filter((r) => (r[0] ?? '').trim()).map((r) => ({ netclass: r[1] || 'Default', pattern: (r[0] ?? '').trim() }));
      if (JSON.stringify(pats) !== JSON.stringify(patterns.map((p) => ({ netclass: p.netclass, pattern: p.pattern })))) ctx.set(`${NS}.netclass_patterns`, pats);
    },
  };
}
