// 原理圖的 Properties 面板內容（KiCad 10.0.8 的 PROPERTIES_PANEL）：每種物件的分組與欄位照 KiCad 的截圖
// （scripts/kicad10-ui 錄製；wxPropertyGrid 不在 AT-SPI 裡，只能看畫面）。不依賴 DOM。
import { SList, Sym, extractSymbol, getAt, list, readPts, setAt, sym, symbolTransform, unitLetters, yesNo, type SchematicDoc, type Vec2 } from '@webos/eda-core';
import { attributeOn, columnWidthOf, imageInfo, rowHeightOf, setColumnWidth, setRowHeight, tableOfCell, tableOrigin, type SchAttribute, type SchEditor } from '@webos/sch-tools';
import type { PropGroup } from '@webos/kicad-ui';
import { LINE_STYLES, colorNode, colorOf, mergeRowGroups, roRow as ro, round6, rowMaker, setStroke, strokeRows, textRows, type Row, type RowGroup } from '../shared/kicad-props';
import { setImageSize, setScale, setTransformOffset, transformOffset } from './image-props';
import { bodyStyleOf, symbolUnits } from './model';

export interface PropContext {
  ed: SchEditor;
  doc: SchematicDoc;
  /** 修改之後通知（重畫、重建連通圖、更新面板）。 */
  changed(): void;
}

/** KiCad 面板標題列的物件種類（SCH_ITEM::GetFriendlyName）。 */
export function propTitle(node: SList): string {
  switch (node.head) {
    case 'symbol':
      return 'Symbol';
    case 'sheet':
      return 'Sheet';
    case 'wire':
      return 'Wire';
    case 'bus':
      return 'Bus';
    case 'polyline':
      // KiCad 讀檔時兩點的 polyline 是圖形線（SCH_LINE），多點的是 SCH_SHAPE
      return readPts(node.child('pts')).length === 2 ? 'Graphic Line' : 'Graphic';
    case 'junction':
      return 'Junction';
    case 'no_connect':
      return 'No-Connect Flag';
    case 'bus_entry':
      return 'Wire Entry';
    case 'label':
      return 'Label';
    case 'global_label':
      return 'Global Label';
    case 'hierarchical_label':
      return 'Hierarchical Label';
    case 'netclass_flag':
      return 'Directive Label';
    case 'text':
      return 'Text';
    case 'text_box':
      return 'Text Box';
    case 'rectangle':
    case 'circle':
    case 'arc':
    case 'bezier':
      return 'Graphic';
    case 'image':
      return 'Bitmap';
    case 'rule_area':
      return 'Rule Area';
    case 'table':
      return 'Table';
    case 'table_cell':
      return 'Table Cell';
    default:
      return node.head;
  }
}

/** 面板的標題與分組；多選時只顯示每個物件都有的欄位（KiCad 以欄位名稱取交集，值不同顯示 <...>）。 */
export function selectionProps(nodes: readonly SList[], ctx: PropContext): { title: string; groups: PropGroup[] } {
  if (nodes.length === 0) return { title: 'No objects selected', groups: [] };
  if (nodes.length === 1) return { title: propTitle(nodes[0]!), groups: propGroups(nodes[0]!, ctx) };
  return { title: `${nodes.length} objects selected`, groups: mergeRowGroups(nodes.map((n) => rowGroups(n, ctx, () => undefined)), (name, fn) => ctx.ed.tx(name, fn), ctx.changed) };
}

/** 單選的分組（修改後通知）。 */
export function propGroups(node: SList, ctx: PropContext): PropGroup[] {
  return rowGroups(node, ctx, ctx.changed);
}

/** 選取物件的分組（KiCad 的顯示順序）。`changed`：單選時每次修改後通知；多選時由合併後的列通知。 */
function rowGroups(node: SList, c: PropContext, changed: () => void): RowGroup[] {
  const ctx: Ctx = { ...c, row: rowMaker(changed), edit: (label, fn) => c.ed.ed.edit(label, node, fn) };
  switch (node.head) {
    case 'symbol':
      return symbolGroups(node, ctx);
    case 'sheet':
      return sheetGroups(node, ctx);
    case 'wire':
    case 'bus':
    case 'polyline':
      return node.head === 'polyline' && readPts(node.child('pts')).length !== 2 ? [] : lineGroups(node, ctx);
    case 'label':
    case 'global_label':
    case 'hierarchical_label':
    case 'netclass_flag':
    case 'text':
      return textGroups(node, ctx);
    case 'rule_area':
      return ruleAreaGroups(node, ctx);
    case 'image':
      return imageGroups(node, ctx);
    case 'table':
      return tableGroups(node, ctx);
    case 'table_cell':
      return cellGroups(node, ctx);
    case 'junction':
      return [
        {
          name: 'Basic Properties',
          rows: [
            ctx.row('Diameter', 'length', node.num('diameter', 0), (v) => ctx.edit('set diameter', () => void node.set('diameter', [round6(Math.max(0, Number(v)))], ['at']))),
            ctx.row('Color', 'color', colorOf(node), (v) => ctx.edit('set color', () => void node.set('color', colorNode(String(v)).items.slice(1), ['at', 'diameter']))),
          ],
        },
      ];
    case 'bus_entry':
      return [{ name: 'Basic Properties', rows: strokeRows(node, ctx.row, ctx.edit, { styleName: 'Wire Style', order: 'style-first', defaultWidth: WIRE_WIDTH }) }];
    default:
      return [];
  }
}

// ───────────── 共用 ─────────────

/** 列的建立與單一物件的可復原修改。 */
interface Ctx extends PropContext {
  row: ReturnType<typeof rowMaker>;
  edit(label: string, fn: () => void): void;
}

/** `(at x y angle)` 移到新的 X 或 Y（整個物件平移，欄位跟著動）。 */
function positionRows(node: SList, ctx: Ctx): Row[] {
  const at = getAt(node);
  return [
    ctx.row('Position X', 'length', at.x, (v) => ctx.ed.move([node], Number(v) - getAt(node).x, 0)),
    ctx.row('Position Y', 'length', at.y, (v) => ctx.ed.move([node], 0, Number(v) - getAt(node).y)),
  ];
}

// ───────────── 點陣圖（KiCad 的「Bitmap」） ─────────────

function imageGroups(node: SList, ctx: Ctx): RowGroup[] {
  const info = imageInfo(node);
  const off = transformOffset(node);
  // 不合法的值（太小、不是數字）不套用；對話框才會跳出錯誤訊息
  const apply = (fn: () => string | null): void => void fn();
  return [
    { name: 'Basic Properties', rows: positionRows(node, ctx) },
    {
      name: 'Image Properties',
      rows: [
        ctx.row('Scale', 'text', String(round6(info?.scale ?? node.num('scale', 1))), (v) => apply(() => setScale(ctx.ed, node, Number(String(v).trim()) || 0))),
        ctx.row('Transform Offset X', 'length', off.x, (v) => setTransformOffset(ctx.ed, node, 'x', Number(v))),
        ctx.row('Transform Offset Y', 'length', off.y, (v) => setTransformOffset(ctx.ed, node, 'y', Number(v))),
        ctx.row('Width', 'length', info?.w ?? 0, info ? (v) => apply(() => setImageSize(ctx.ed, node, 'w', Number(v))) : undefined),
        ctx.row('Height', 'length', info?.h ?? 0, info ? (v) => apply(() => setImageSize(ctx.ed, node, 'h', Number(v))) : undefined),
      ],
    },
  ];
}

// ───────────── 表格與儲存格（KiCad 10.0.8 截圖：kicad10/dialogs/table/） ─────────────

/** 整張表格：Basic Properties（Start X／Y）、Table Properties（外框、標題列線、列與欄的分隔線）。 */
function tableGroups(node: SList, ctx: Ctx): RowGroup[] {
  const o = tableOrigin(node);
  const yes = (n: SList | undefined, k: string): boolean => (n?.text(k) ?? 'yes') !== 'no';
  const mine = (key: 'border' | 'separators'): SList =>
    node.child(key) ?? node.set(key, [list(key === 'border' ? 'external' : 'rows', yesNo(true)), list(key === 'border' ? 'header' : 'cols', yesNo(true)), list('stroke', list('width', 0), list('type', sym('solid')))], key === 'border' ? ['column_count'] : ['border']);
  const border = node.child('border');
  const sep = node.child('separators');
  const styleText = (n: SList | undefined): string => {
    const t = n?.child('stroke')?.text('type') ?? 'solid';
    return LINE_STYLES.find(([, f]) => f === t)?.[0] === 'Default' ? 'Solid' : (LINE_STYLES.find(([, f]) => f === t)?.[0] ?? 'Solid');
  };
  const line = (key: 'border' | 'separators', n: SList | undefined, names: [string, string, string]): Row[] => [
    ctx.row(names[0], 'length', n?.child('stroke')?.num('width', 0) ?? 0, (v) => ctx.edit('set line width', () => setStroke(mine(key), 'width', round6(Math.max(0, Number(v)))))),
    ctx.row(names[1], 'choice', styleText(n), (v) => ctx.edit('set line style', () => setStroke(mine(key), 'type', LINE_STYLES.find(([nm]) => nm === v)?.[1] ?? 'solid')), { choices: LINE_STYLES.filter(([nm]) => nm !== 'Default').map(([nm]) => nm) }),
    ctx.row(names[2], 'color', colorOf(n?.child('stroke')), (v) => ctx.edit('set line color', () => setStroke(mine(key), 'color', colorNode(String(v))))),
  ];
  return [
    {
      name: 'Basic Properties',
      rows: [
        ctx.row('Start X', 'length', o.x, (v) => ctx.ed.move([node], Number(v) - tableOrigin(node).x, 0)),
        ctx.row('Start Y', 'length', o.y, (v) => ctx.ed.move([node], 0, Number(v) - tableOrigin(node).y)),
      ],
    },
    {
      name: 'Table Properties',
      rows: [
        ctx.row('External Border', 'bool', yes(border, 'external'), (v) => ctx.edit('set external border', () => void mine('border').set('external', [yesNo(!!v)], []))),
        ctx.row('Header Border', 'bool', yes(border, 'header'), (v) => ctx.edit('set header border', () => void mine('border').set('header', [yesNo(!!v)], ['external']))),
        ...line('border', border, ['Border Width', 'Border Style', 'Border Color']),
        ctx.row('Row Separators', 'bool', yes(sep, 'rows'), (v) => ctx.edit('set row separators', () => void mine('separators').set('rows', [yesNo(!!v)], []))),
        ctx.row('Cell Separators', 'bool', yes(sep, 'cols'), (v) => ctx.edit('set cell separators', () => void mine('separators').set('cols', [yesNo(!!v)], ['rows']))),
        ...line('separators', sep, ['Separators Width', 'Separators Style', 'Separators Color']),
      ],
    },
  ];
}

/** 儲存格：Table（欄寬、列高）、Cell Properties（背景填色）、Margins、Text Properties。 */
function cellGroups(node: SList, ctx: Ctx): RowGroup[] {
  const table = tableOfCell(ctx.doc.root, node);
  const onTable = (label: string, fn: (t: SList) => void): void => {
    if (table) ctx.ed.ed.edit(label, table, () => fn(table));
  };
  const fill = node.child('fill');
  const fillColor = (): SList => node.child('fill') ?? node.set('fill', [list('type', sym('none'))], ['span', 'margins']);
  const m = node.child('margins');
  const margins = (): number[] => [0, 1, 2, 3].map((i) => m?.argNum(i) ?? 0.9525);
  const margin = (i: number, name: string): Row =>
    ctx.row(`Margin ${name}`, 'length', margins()[i]!, (v) =>
      ctx.edit('set margin', () => {
        const a = margins();
        a[i] = round6(Math.max(0, Number(v)));
        node.set('margins', a, ['size']);
      }),
    );
  return [
    {
      name: 'Table',
      rows: [
        ctx.row('Column Width', 'length', table ? columnWidthOf(table, node) : 0, (v) => onTable('set column width', (t) => setColumnWidth(t, node, Number(v)))),
        ctx.row('Row Height', 'length', table ? rowHeightOf(table, node) : 0, (v) => onTable('set row height', (t) => setRowHeight(t, node, Number(v)))),
      ],
    },
    {
      name: 'Cell Properties',
      rows: [
        ctx.row('Background Fill', 'bool', (fill?.text('type') ?? 'none') === 'color', (v) =>
          ctx.edit('set background fill', () => {
            const f = fillColor();
            f.set('type', [sym(v ? 'color' : 'none')]);
            if (v && !f.child('color')) f.set('color', [0, 0, 0, 0], ['type']);
          }),
        ),
        ctx.row('Background Fill Color', 'color', colorOf(fill), (v) => ctx.edit('set background fill color', () => void fillColor().set('color', colorNode(String(v)).items.slice(1), ['type']))),
      ],
    },
    { name: 'Margins', rows: [margin(0, 'Left'), margin(1, 'Top'), margin(2, 'Right'), margin(3, 'Bottom')] },
    { name: 'Text Properties', rows: textRows(node, ctx.row, ctx.edit, { text: { value: node.argText(0) ?? '', set: (v) => ctx.ed.setText(node, v) } }) },
  ];
}

// ───────────── 符號 ─────────────

const ORIENTATIONS = ['0', '90', '180', '270'];

function symbolGroups(node: SList, ctx: Ctx): RowGroup[] {
  const { ed, doc } = ctx;
  const def = doc.libSymbolNode(node.text('lib_name') ?? node.text('lib_id') ?? '');
  const shape = def ? extractSymbol(def) : undefined;
  const libProp = (name: string) => shape?.properties.get(name) ?? '';
  const field = (name: string) => node.children('property').find((p) => p.argText(0) === name)?.argText(1) ?? '';
  const fieldRow = (name: string) => ctx.row(name, 'text', field(name), (v) => ed.setField(node, name, String(v)));
  const mirror = node.text('mirror') ?? '';
  const at = getAt(node);
  const { units, alternate } = symbolUnits(doc, node);
  // 腳位編號／名稱的顯示在庫符號上（`(pin_numbers (hide yes))`、`(pin_names (offset …) (hide yes))`）
  const pinFlag = (head: 'pin_numbers' | 'pin_names') => !(def?.child(head)?.flag('hide') ?? false);
  const setPinFlag = (head: 'pin_numbers' | 'pin_names', show: boolean) => {
    if (!def) return;
    ed.ed.edit(`set ${head}`, def, () => {
      const c = def.child(head) ?? def.set(head, [], ['exclude_from_sim', 'power']);
      // 舊格式的單獨旗標 `hide` 換成 `(hide yes)`
      for (let i = c.items.length - 1; i >= 1; i--) {
        const x = c.items[i];
        if (x instanceof Sym && x.text === 'hide') c.items.splice(i, 1);
      }
      c.removeChild('hide');
      if (!show) c.set('hide', [yesNo(true)], ['offset']);
      if (c.items.length === 1) def.remove(c);
    });
  };
  const pinOffset = def?.child('pin_names')?.num('offset', 0.508) ?? 0.508;
  const basic: Row[] = [
    ctx.row('Pin numbers', 'bool', pinFlag('pin_numbers'), def ? (v) => setPinFlag('pin_numbers', !!v) : undefined),
    ctx.row('Pin names', 'bool', pinFlag('pin_names'), def ? (v) => setPinFlag('pin_names', !!v) : undefined),
    ...positionRows(node, ctx),
    ctx.row('Orientation', 'choice', String(normAngle(at.angle)), (v) => setOrientation(ed, node, Number(v), mirror), { choices: ORIENTATIONS }),
    ctx.row('Mirror X', 'bool', mirror.includes('x'), (v) => setOrientation(ed, node, at.angle, v ? (mirror.includes('y') ? 'xy' : 'x') : mirror.replace('x', ''))),
    ctx.row('Mirror Y', 'bool', mirror.includes('y'), (v) => setOrientation(ed, node, at.angle, v ? (mirror.includes('x') ? 'xy' : 'y') : mirror.replace('y', ''))),
  ];
  if (units > 1) {
    const letters = Array.from({ length: units }, (_, i) => unitLetters(i + 1));
    basic.push(ctx.row('Unit', 'choice', unitLetters(node.num('unit', 1)), (v) => ed.setUnit(node, letters.indexOf(String(v)) + 1), { choices: letters }));
  }
  if (alternate) {
    basic.push(ctx.row('Body Style', 'choice', bodyStyleOf(node) > 1 ? 'Alternate' : 'Standard', (v) => ed.setBodyStyle(node, v === 'Alternate' ? 2 : 1), { choices: ['Standard', 'Alternate'] }));
  }
  const mandatory = new Set(['Reference', 'Value', 'Footprint', 'Datasheet', 'Description']);
  const fields: Row[] = [
    fieldRow('Reference'),
    fieldRow('Value'),
    ro('Library Link', 'text', node.text('lib_id') ?? ''),
    ro('Library Description', 'text', libProp('Description')),
    ro('Keywords', 'text', libProp('ki_keywords')),
    fieldRow('Datasheet'),
    fieldRow('Description'),
    fieldRow('Footprint'),
    ...node
      .children('property')
      .map((p) => p.argText(0) ?? '')
      .filter((n) => n && !mandatory.has(n) && !n.startsWith('ki_'))
      .map(fieldRow),
  ];
  const attr = (name: string, a: SchAttribute) => ctx.row(name, 'bool', attributeOn(node, a), (v) => ed.setAttribute([node], a, !!v));
  return [
    { name: 'Basic Properties', rows: basic },
    { name: 'Fields', rows: fields },
    {
      name: 'Attributes',
      rows: [
        attr('Exclude From Simulation', 'excludeFromSim'),
        attr('Exclude From Bill of Materials', 'excludeFromBom'),
        attr('Exclude From Board', 'excludeFromBoard'),
        attr('Exclude From Position Files', 'excludeFromPosFiles'),
        attr('Do not Populate', 'dnp'),
      ],
    },
    {
      name: 'Pin Display',
      rows: [
        ctx.row('Show Pin Number', 'bool', pinFlag('pin_numbers'), def ? (v) => setPinFlag('pin_numbers', !!v) : undefined),
        ctx.row('Show Pin Name', 'bool', pinFlag('pin_names'), def ? (v) => setPinFlag('pin_names', !!v) : undefined),
        ctx.row('Pin Name Position Offset', 'length', pinOffset, def ? (v) => ed.ed.edit('set pin name offset', def, () => {
          const c = def.child('pin_names') ?? def.set('pin_names', [], ['pin_numbers', 'exclude_from_sim', 'power']);
          c.set('offset', [Number(v)]);
        }) : undefined),
      ],
    },
  ];
}

const normAngle = (a: number) => ((Math.round(a) % 360) + 360) % 360;

/**
 * 設定符號的方向與鏡射（KiCad 的 Orientation／Mirror X／Mirror Y：檔案中的角度與 `(mirror …)` 旗標）。
 * 先用畫面上的翻轉／旋轉做出相同的變換（欄位跟著動），再把 `(at …)`、`(mirror …)` 寫成指定的表示法
 * （例如 Mirror Y＋0° 與 Mirror X＋180° 是同一個變換）。一個復原步驟。
 */
export function setOrientation(ed: SchEditor, node: SList, angle: number, mirror: string): void {
  // 檔案只能寫一個鏡射旗標：X＋Y 鏡射等於轉 180°
  let m = mirror;
  if (m.length === 2) {
    m = '';
    angle += 180;
  }
  const matrix = (a: number, mi: string) => {
    const t = symbolTransform({ x: 0, y: 0 }, a, mi);
    return [t.a, t.b, t.c, t.d].map((x) => Math.round(x));
  };
  const target = matrix(angle, m);
  const current = () => matrix(getAt(node).angle, node.text('mirror') ?? '');
  const same = (x: number[], y: number[]) => x.every((v, i) => v === y[i]);
  const det = (x: number[]) => x[0]! * x[3]! - x[1]! * x[2]!;
  ed.tx('set orientation', () => {
    if (det(current()) !== det(target)) ed.mirror([node], 'y', getAt(node));
    for (let i = 0; i < 4 && !same(current(), target); i++) ed.rotate([node], 90, getAt(node));
    ed.ed.edit('set orientation', node, () => {
      const at = getAt(node);
      setAt(node, { x: at.x, y: at.y, angle: normAngle(angle) });
      if (m) node.set('mirror', [sym(m)], ['at']);
      else node.removeChild('mirror');
    });
  });
}

// ───────────── 階層圖紙 ─────────────

function sheetGroups(node: SList, ctx: Ctx): RowGroup[] {
  const { ed } = ctx;
  const prop = (name: string) => node.children('property').find((p) => p.argText(0) === name)?.argText(1) ?? '';
  const attr = (name: string, a: SchAttribute) => ctx.row(name, 'bool', attributeOn(node, a), (v) => ed.setAttribute([node], a, !!v));
  const stroke = node.child('stroke');
  return [
    {
      name: 'Basic Properties',
      rows: [
        ctx.row('Sheet Name', 'text', prop('Sheetname'), (v) => ed.setProperty(node, 'Sheetname', String(v))),
        ctx.row('Border Width', 'length', stroke?.num('width', 0) ?? 0, (v) => ctx.edit('set border width', () => setStroke(node, 'width', round6(Math.max(0, Number(v)))))),
        ctx.row('Border Color', 'color', colorOf(stroke), (v) => ctx.edit('set border color', () => setStroke(node, 'color', colorNode(String(v))))),
        ctx.row('Background Color', 'color', colorOf(node.child('fill')), (v) => ctx.edit('set fill', () => {
          const f = node.child('fill') ?? node.set('fill', [], ['stroke']);
          f.set('color', colorNode(String(v)).items.slice(1));
        })),
      ],
    },
    {
      name: 'Attributes',
      rows: [
        attr('Exclude From Board', 'excludeFromBoard'),
        attr('Exclude From Simulation', 'excludeFromSim'),
        attr('Exclude From Bill of Materials', 'excludeFromBom'),
        attr('Do not Populate', 'dnp'),
      ],
    },
    { name: 'Fields', rows: [ctx.row('Sheetfile', 'text', prop('Sheetfile'), (v) => ed.setProperty(node, 'Sheetfile', String(v)))] },
  ];
}

// ───────────── 導線、匯流排、圖形線 ─────────────

function lineGroups(node: SList, ctx: Ctx): RowGroup[] {
  const pts = readPts(node.child('pts'));
  const [a, b] = [pts[0] ?? { x: 0, y: 0 }, pts[1] ?? { x: 0, y: 0 }];
  const setPt = (i: 0 | 1, p: Partial<Vec2>) =>
    ctx.edit('edit points', () => {
      const xy = node.child('pts')?.children('xy')[i];
      if (!xy) return;
      if (p.x !== undefined) xy.items[1] = round6(p.x);
      if (p.y !== undefined) xy.items[2] = round6(p.y);
    });
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  return [
    {
      name: 'Basic Properties',
      rows: [
        ctx.row('Start X', 'length', a.x, (v) => setPt(0, { x: Number(v) })),
        ctx.row('Start Y', 'length', a.y, (v) => setPt(0, { y: Number(v) })),
        ctx.row('End X', 'length', b.x, (v) => setPt(1, { x: Number(v) })),
        ctx.row('End Y', 'length', b.y, (v) => setPt(1, { y: Number(v) })),
        ctx.row('Length', 'length', length, (v) => {
          // KiCad：沿原方向改變終點
          const l = Math.max(0, Number(v));
          const ux = length > 0 ? (b.x - a.x) / length : 1;
          const uy = length > 0 ? (b.y - a.y) / length : 0;
          setPt(1, { x: a.x + ux * l, y: a.y + uy * l });
        }),
        ...(node.head === 'polyline'
          ? strokeRows(node, ctx.row, ctx.edit, { styleName: 'Line Style', order: 'style-first', defaultStyle: 'Solid' })
          : strokeRows(node, ctx.row, ctx.edit, { styleName: 'Wire Style', order: 'style-first' })),
      ],
    },
  ];
}

/**
 * 規則區域（KiCad 10.0.8 截圖 `kicad10/colors/drawing.md`）：Attributes（四個旗標）與 Shape Properties
 * （Shape 唯讀 Polygon、Line Width、Line Style、Line Color、Fill、Fill Color；線與填色寫在裡面的 `polyline`）。
 */
function ruleAreaGroups(node: SList, ctx: Ctx): RowGroup[] {
  const poly = node.child('polyline');
  const attr = (name: string, a: SchAttribute) => ctx.row(name, 'bool', attributeOn(node, a), (v) => ctx.ed.setAttribute([node], a, !!v));
  const groups: RowGroup[] = [
    {
      name: 'Attributes',
      rows: [attr('Exclude From Board', 'excludeFromBoard'), attr('Exclude From Simulation', 'excludeFromSim'), attr('Exclude From Bill of Materials', 'excludeFromBom'), attr('Do not Populate', 'dnp')],
    },
  ];
  if (!poly) return groups;
  const fill = poly.child('fill');
  const fillType = fill?.text('type') ?? 'none';
  const fillName = FILL_NAMES.find(([, f]) => f === fillType)?.[0] ?? 'None';
  const editPoly = (label: string, fn: () => void) => ctx.edit(label, fn);
  groups.push({
    name: 'Shape Properties',
    rows: [
      ro('Shape', 'text', 'Polygon'),
      ...strokeRows(poly, ctx.row, editPoly, { styleName: 'Line Style', colorName: 'Line Color', order: 'width-first', defaultStyle: 'Solid' }),
      ctx.row('Fill', 'choice', fillName, (v) => editPoly('set fill', () => void (poly.child('fill') ?? poly.set('fill', [list('type', sym('none'))], ['stroke'])).set('type', [sym(FILL_NAMES.find(([n]) => n === v)?.[1] ?? 'none')])), { choices: FILL_NAMES.map(([n]) => n) }),
      ctx.row('Fill Color', 'color', colorOf(fill), (v) => editPoly('set fill color', () => void (poly.child('fill') ?? poly.set('fill', [list('type', sym('none'))], ['stroke'])).set('color', colorNode(String(v)).items.slice(1), ['type']))),
    ],
  });
  return groups;
}

const FILL_NAMES: readonly [string, string][] = [
  ['None', 'none'],
  ['Hatched', 'hatch'],
  ['Reverse Hatched', 'reverse_hatch'],
  ['Cross-hatched', 'cross_hatch'],
  ['Solid', 'color'],
];

/** KiCad 的預設導線寬度 6 mil（Wire Entry 的寬度是 0 時面板顯示實際寬度）。 */
const WIRE_WIDTH = 0.1524;

// ───────────── 標籤、文字 ─────────────

/** 標籤形狀（LABEL_FLAG_SHAPE）：面板文字 ↔ 檔案的 `(shape …)`。 */
export const LABEL_SHAPES: readonly [string, string][] = [
  ['Input', 'input'],
  ['Output', 'output'],
  ['Bidirectional', 'bidirectional'],
  ['Tri-State', 'tri_state'],
  ['Passive', 'passive'],
];

function textGroups(node: SList, ctx: Ctx): RowGroup[] {
  const { ed } = ctx;
  const rows = textRows(node, ctx.row, ctx.edit, {
    text: node.head === 'netclass_flag' ? undefined : { value: node.argText(0) ?? '', set: (v) => ed.setText(node, v) },
    minimal: node.head === 'netclass_flag',
    hyperlink: node.head === 'text',
  });
  const groups: RowGroup[] = [];
  if (node.head === 'global_label' || node.head === 'hierarchical_label') {
    const shape = node.text('shape') ?? 'input';
    groups.push({
      name: 'Basic Properties',
      rows: [ctx.row('Shape', 'choice', LABEL_SHAPES.find(([, f]) => f === shape)?.[0] ?? shape, (v) => ctx.edit('set shape', () => void node.set('shape', [sym(LABEL_SHAPES.find(([n]) => n === v)?.[1] ?? 'input')], [])), { choices: LABEL_SHAPES.map(([n]) => n) })],
    });
  } else if (node.head === 'netclass_flag') {
    groups.push({ name: 'Basic Properties', rows: [ctx.row('Pin length', 'length', node.num('length', 2.54), (v) => ctx.edit('set length', () => void node.set('length', [round6(Math.max(0, Number(v)))], [])))] });
  }
  groups.push({ name: 'Text Properties', rows });
  return groups;
}
