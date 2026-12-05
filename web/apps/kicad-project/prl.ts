// KiCad 專案本機設定檔（.kicad_prl）讀寫：保留所有未知欄位（PARITY §4.1 / PLAN §1-7）。

export interface PrlMeta {
  filename?: string;
  version?: number;
  [key: string]: unknown;
}

export interface KicadPrl {
  meta?: PrlMeta;
  board?: Record<string, unknown>;
  pcbnew?: Record<string, unknown>;
  schematics?: Record<string, unknown>;
  [key: string]: unknown;
}

export function defaultPrl(filename: string): KicadPrl {
  return {
    board: {
      active_layer: 0,
      visible_elements: 'FFFFFF7F',
      visible_layers: 'FFFFFFFF',
    },
    meta: {
      filename,
      version: 5,
    },
  };
}

export function parsePrl(raw: string, fallbackFilename = ''): KicadPrl {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid .kicad_prl JSON');
  const obj = parsed as KicadPrl;
  if (!obj.meta && fallbackFilename) obj.meta = { filename: fallbackFilename, version: 5 };
  return obj;
}

export function serializePrl(prl: KicadPrl): string {
  return `${JSON.stringify(prl, null, 2)}\n`;
}
