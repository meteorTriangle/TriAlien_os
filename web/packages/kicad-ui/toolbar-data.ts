// KiCad 10 工具列設定（kicad10/toolbars/*-toolbars.json：在 KiCad 勾選「Customize toolbars」後由 KiCad 寫出的預設內容）。
export type ToolbarItem =
  | { type: 'TOOL'; name: string }
  | { type: 'SEPARATOR' }
  | { type: 'SPACER'; size?: number }
  | { type: 'TB_GROUP'; group_name: string; group_items: { type: 'TOOL'; name: string }[] }
  | { type: 'CONTROL'; name: string };

export interface ToolbarSet {
  LEFT: ToolbarItem[];
  RIGHT: ToolbarItem[];
  TOP_MAIN: ToolbarItem[];
  TOP_AUX?: ToolbarItem[];
}

/** 解析 KiCad 的工具列 JSON（{meta, toolbars:[{name, contents}]}）。 */
export function parseToolbars(json: string): ToolbarSet {
  const d = JSON.parse(json) as { toolbars: { name: string; contents: ToolbarItem[] }[] };
  const out: Partial<ToolbarSet> = {};
  for (const t of d.toolbars) (out as Record<string, ToolbarItem[]>)[t.name] = t.contents;
  if (!out.LEFT || !out.RIGHT || !out.TOP_MAIN) throw new Error('toolbar set missing LEFT/RIGHT/TOP_MAIN');
  return out as ToolbarSet;
}

/** 工具列中所有工具的動作名稱（含群組內的項目，不含 CONTROL）。 */
export function toolbarActions(items: ToolbarItem[]): string[] {
  return items.flatMap((i) => (i.type === 'TOOL' ? [i.name] : i.type === 'TB_GROUP' ? i.group_items.map((g) => g.name) : []));
}
