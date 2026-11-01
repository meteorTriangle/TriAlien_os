import { readSheet, sym, type LabelShape, type SList, type SchematicDoc } from '@webos/eda-core';
import type { SchEditor } from './ops';

export interface SheetPinStatus {
  /** 子圖有階層標籤、但圖紙上沒有同名腳位。 */
  missingPins: { name: string; shape: string }[];
  /** 圖紙上有腳位、但子圖沒有同名的階層標籤。 */
  missingLabels: { name: string; shape: string; pin: SList }[];
  /** 兩邊名稱相同但形狀（input／output…）不同。 */
  shapeMismatch: { name: string; pinShape: string; labelShape: string }[];
}

/** 比對圖紙腳位與子圖的階層標籤。 */
export function sheetPinStatus(sheetNode: SList, child: SchematicDoc): SheetPinStatus {
  const pins = readSheet(sheetNode).pins;
  const labels = child.hierLabels().map((l) => ({ name: l.argText(0) ?? '', shape: l.text('shape') ?? 'bidirectional' }));
  const status: SheetPinStatus = { missingPins: [], missingLabels: [], shapeMismatch: [] };
  for (const l of labels) {
    const p = pins.find((x) => x.name === l.name);
    if (!p) status.missingPins.push(l);
    else if (p.type !== l.shape) status.shapeMismatch.push({ name: l.name, pinShape: p.type, labelShape: l.shape });
  }
  for (const p of pins) if (!labels.some((l) => l.name === p.name)) status.missingLabels.push({ name: p.name, shape: p.type, pin: p.node });
  return status;
}

export interface SyncOptions {
  /** 為子圖中沒有腳位的階層標籤在圖紙上補腳位（預設 true）。 */
  addPins?: boolean;
  /** 刪除子圖中沒有對應階層標籤的圖紙腳位（預設 false）。 */
  removePins?: boolean;
  /** 為圖紙上沒有對應標籤的腳位在子圖補階層標籤（預設 false）。 */
  addLabels?: boolean;
  /** 形狀不同時，以子圖的標籤為準修改腳位形狀（預設 true）。 */
  fixShapes?: boolean;
}

/**
 * 同步圖紙腳位與子圖的階層標籤。圖紙屬於 `parent` 這個文件、標籤屬於 `child`；
 * 兩邊各是一個復原步驟（各自的歷史）。回傳做了哪些變更。
 */
export function syncSheetPins(parent: SchEditor, sheetNode: SList, child: SchEditor, opts: SyncOptions = {}): { addedPins: string[]; removedPins: string[]; addedLabels: string[]; fixedShapes: string[] } {
  const st = sheetPinStatus(sheetNode, child.doc);
  const out = { addedPins: [] as string[], removedPins: [] as string[], addedLabels: [] as string[], fixedShapes: [] as string[] };
  parent.tx('sync sheet pins', () => {
    if (opts.addPins ?? true) {
      for (const m of st.missingPins) {
        const shape = m.shape as LabelShape;
        parent.addSheetPin(sheetNode, m.name, shape, shape === 'output' ? 'right' : 'left');
        out.addedPins.push(m.name);
      }
    }
    if (opts.removePins) {
      for (const m of st.missingLabels) {
        parent.removeSheetPin(sheetNode, m.pin);
        out.removedPins.push(m.name);
      }
    }
    if (opts.fixShapes ?? true) {
      for (const m of st.shapeMismatch) {
        const pin = sheetNode.children('pin').find((p) => p.argText(0) === m.name);
        if (!pin) continue;
        parent.ed.edit('fix sheet pin shape', pin, () => void (pin.items[2] = sym(m.labelShape)));
        out.fixedShapes.push(m.name);
      }
    }
  });
  if (opts.addLabels) {
    child.tx('add hierarchical labels', () => {
      let k = 0;
      const base = child.doc.hierLabels().length;
      for (const m of st.missingLabels) {
        child.addLabel({ kind: 'hierarchical', text: m.name, at: { x: 25.4, y: 25.4 + (base + k) * 5.08 }, angle: 0, shape: m.shape as LabelShape });
        out.addedLabels.push(m.name);
        k++;
      }
    });
  }
  return out;
}
