// 原理圖選取一個物件時的訊息面板欄位。名稱、順序與值的寫法照 KiCad 10.0.8 的執行畫面（kicad10/panels/messages.md）。
import type { SList } from '@webos/eda-core';
import { readSymbolInstance } from '@webos/eda-core';
import type { MessageField } from '@webos/kicad-ui';
import { cellAddress, cellRect, columnCount, imageInfo, instanceRef, tableOfCell, type SchGraph, type SheetInst } from '@webos/sch-tools';

export interface MessageContext {
  sheet: SheetInst;
  projectName: string;
  graph(): SchGraph;
  /** 專案沒有自訂網路類別時是 'Default'；否則解析尚未支援，不顯示該欄。 */
  netclass?: string;
  length(mm: number): string;
}

const LINE_STYLES: Record<string, string> = { solid: 'Solid', dash: 'Dashed', dot: 'Dotted', dash_dot: 'Dash-Dot', dash_dot_dot: 'Dash-Dot-Dot' };

const stroke = (n: SList, fallback: string): string => LINE_STYLES[n.child('stroke')?.text('type') ?? ''] ?? fallback;

const prop = (n: SList, name: string): string => n.children('property').find((p) => p.argText(0) === name)?.argText(1) ?? '';

function textFields(n: SList, ctx: MessageContext): MessageField[] {
  const effects = n.child('effects');
  const font = effects?.child('font');
  const on = (k: string): boolean => font?.flag(k) === true;
  const justify = effects?.child('justify')?.items.map(String) ?? [];
  return [
    ['Font', font?.text('face') || 'Default'],
    ['Style', on('bold') && on('italic') ? 'Bold Italic' : on('bold') ? 'Bold' : on('italic') ? 'Italic' : 'Normal'],
    ['Text Size', ctx.length(font?.child('size')?.argNum(1) || 1.27)],
    ['Justification', justify.includes('right') ? 'Align right' : justify.includes('left') ? 'Align left' : 'Align center'],
  ];
}

function connectionName(n: SList, ctx: MessageContext): string {
  const g = ctx.graph();
  const sub = g.subs.find((s) => s.sheet.index === ctx.sheet.index && s.items.some((i) => i.node === n));
  return (sub && g.nets[sub.net]?.drivers[0]?.name) || `${ctx.sheet.namePath}<NO NET>`;
}

const netFields = (n: SList, ctx: MessageContext, netclass = true): MessageField[] => [['Connection Name', connectionName(n, ctx)], ...(netclass && ctx.netclass ? ([['Resolved Netclass', ctx.netclass]] as MessageField[]) : [])];

function symbolFields(n: SList, ctx: MessageContext): MessageField[] {
  const s = readSymbolInstance(n);
  const lib = ctx.sheet.doc.libSymbolNode(s.libName ?? s.libId) ?? ctx.sheet.doc.libSymbolNode(s.libId);
  const colon = s.libId.indexOf(':');
  const value = s.properties.get('Value') ?? '';
  const footprint = s.properties.get('Footprint') || '<Unknown>';
  const description = s.properties.get('Description') || (lib ? prop(lib, 'Description') : '');
  const about: MessageField = [`Description: ${description}`, `Keywords: ${lib ? prop(lib, 'ki_keywords') : ''}`];
  const library: MessageField = ['Library', colon < 0 ? '' : s.libId.slice(0, colon)];
  if (lib?.child('power')) return [['Power symbol', value], library, ['Footprint', footprint], about];
  return [['Reference', instanceRef(s, ctx.sheet).ref], ['Value', value], ['Name', s.libId.slice(colon + 1)], library, ['Footprint', footprint], about];
}

const LABELS: Record<string, string> = { label: 'Label', global_label: 'Global Label', hierarchical_label: 'Hierarchical Label', directive_label: 'Directive Label', netclass_flag: 'Directive Label' };

const title = (s: string): string => s.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** KiCad 沒有列出資料的物件（接點、不連接標記、匯流排入口…）回傳空陣列。 */
export function messageFields(n: SList, ctx: MessageContext): MessageField[] {
  switch (n.head) {
    case 'symbol':
      return symbolFields(n, ctx);
    case 'wire':
    case 'bus':
      return [['Line Type', title(n.head)], ['Line Style', stroke(n, 'from netclass')], ...netFields(n, ctx, n.head === 'wire')];
    case 'polyline':
      return [['Line Type', 'Graphical'], ['Line Style', stroke(n, 'from netclass')]];
    case 'rule_area': {
      // KiCad 10.0.8 的 Rule Area：第一欄只有標題，其後是點數、線型、線寬、Resolved netclass
      const poly = n.child('polyline');
      return [['Rule Area', ''], ['Points', String(poly?.child('pts')?.children('xy').length ?? 0)], ['Line Style', poly ? stroke(poly, 'Default') : 'Default'], ['Line Width', ctx.length(poly?.child('stroke')?.num('width', 0) ?? 0)], ['Resolved netclass', '<None>']];
    }
    case 'label':
    case 'global_label':
    case 'hierarchical_label':
      return [
        [LABELS[n.head]!, n.argText(0) ?? ''],
        ...(n.head === 'label' ? [] : ([['Type', title(n.text('shape') ?? 'input')]] as MessageField[])),
        ...textFields(n, ctx),
        ...netFields(n, ctx),
      ];
    case 'directive_label':
    case 'netclass_flag':
      return [[LABELS[n.head]!, ''], ...textFields(n, ctx), ...netFields(n, ctx)];
    case 'text':
      return [['Text', n.argText(0) ?? ''], ...textFields(n, ctx)];
    case 'text_box': {
      const size = n.child('size');
      return [
        ['Text Box', n.argText(0) ?? ''],
        ...textFields(n, ctx).slice(0, 3),
        ['Box Width', ctx.length(Math.abs(size?.argNum(0) ?? 0))],
        ['Box Height', ctx.length(Math.abs(size?.argNum(1) ?? 0))],
        ['Line Style', stroke(n, 'Default')],
        ['Line Width', ctx.length(n.child('stroke')?.num('width', 0) ?? 0)],
      ];
    }
    case 'rectangle': {
      const a = n.child('start');
      const b = n.child('end');
      return [
        ['Shape', 'Rectangle'],
        ['Width', ctx.length(Math.abs((b?.argNum(0) ?? 0) - (a?.argNum(0) ?? 0)))],
        ['Height', ctx.length(Math.abs((b?.argNum(1) ?? 0) - (a?.argNum(1) ?? 0)))],
        ['Line Style', stroke(n, 'Default')],
        ['Line Width', ctx.length(n.child('stroke')?.num('width', 0) ?? 0)],
      ];
    }
    case 'circle':
    case 'arc':
    case 'bezier':
      return [['Shape', title(n.head)], ['Line Style', stroke(n, 'Default')], ['Line Width', ctx.length(n.child('stroke')?.num('width', 0) ?? 0)]];
    case 'image': {
      // KiCad：Bitmap（標題）、PPI、Scale（6 位小數）、Width、Height
      // 訊息面板的 mils 取整數（實測：66.665 mils 的高顯示 67 mils）
      const info = imageInfo(n);
      const size = (mm: number): string => ctx.length(mm).replace(/^(-?[\d.]+) mils$/, (_, v: string) => `${Math.round(Number(v))} mils`);
      return [['Bitmap', ''], ['PPI', String(info?.ppi ?? 300)], ['Scale', (info?.scale ?? n.num('scale', 1)).toFixed(6)], ['Width', size(info?.w ?? 0)], ['Height', size(info?.h ?? 0)]];
    }
    case 'table':
      return [['Table', `${columnCount(n)} Columns`]];
    case 'table_cell': {
      // 實測：位址是欄字母＋從 0 起算的列；Text 的換行顯示成空白；寬高是合併後的整格
      const table = tableOfCell(ctx.sheet.doc.root, n);
      const r = cellRect(n);
      return [
        ['Table Cell', table ? cellAddress(table, n) : ''],
        ['Text', (n.argText(0) ?? '').replaceAll('\n', ' ')],
        ['Cell Width', ctx.length(r.w)],
        ['Cell Height', ctx.length(r.h)],
        ...textFields(n, ctx).slice(0, 3),
      ];
    }
    case 'sheet': {
      const name = prop(n, 'Sheetname') || prop(n, 'Sheet name');
      return [
        ['Sheet Name', name],
        ['Hierarchical Path', `${ctx.projectName}${ctx.sheet.namePath}${name}`],
        ['File Name', prop(n, 'Sheetfile') || prop(n, 'Sheet file')],
      ];
    }
    default:
      return [];
  }
}
