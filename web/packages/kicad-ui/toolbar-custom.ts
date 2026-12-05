// 【v10】可自訂工具列（新增、移除、調整順序、重設預設）
import type { ToolbarItem } from './toolbar-data';

export function addToolbarItem(items: readonly ToolbarItem[], item: ToolbarItem, index = items.length): ToolbarItem[] {
  const out = [...items];
  const at = Math.max(0, Math.min(index, out.length));
  out.splice(at, 0, item);
  return out;
}

export function removeToolbarItem(items: readonly ToolbarItem[], index: number): ToolbarItem[] {
  if (index < 0 || index >= items.length) return [...items];
  return items.filter((_, i) => i !== index);
}

export function moveToolbarItem(items: readonly ToolbarItem[], from: number, to: number): ToolbarItem[] {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || from === to) return [...items];
  const out = [...items];
  const [moved] = out.splice(from, 1);
  out.splice(to, 0, moved);
  return out;
}

export function serializeCustomToolbar(items: readonly ToolbarItem[]): string {
  return JSON.stringify(items);
}

export function parseCustomToolbar(raw: string | null | undefined, fallback: readonly ToolbarItem[]): ToolbarItem[] {
  if (!raw) return [...fallback];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [...fallback];
    return v as ToolbarItem[];
  } catch {
    return [...fallback];
  }
}
