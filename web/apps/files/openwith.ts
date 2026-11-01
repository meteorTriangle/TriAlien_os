// 「開啟方式」選單項目：把殼層回傳的候選開啟方式整理成可顯示的清單（純邏輯）。
import type { HandlerInfo, HandlersResult } from '../../src/sdk/protocol';

export interface OpenWithItem {
  key: string;
  appId: string;
  label: string;
  /** true：不是殼層關聯的候選（只在沒有時補上文字編輯器），要用 launch 開啟，也不能設為預設。 */
  fallback: boolean;
  isDefault: boolean;
}

const ROLE_LABEL: Record<HandlerInfo['role'], string> = { open: '', edit: '編輯', preview: '預覽' };

/** 所有檔案都可以用文字編輯器開啟：候選中沒有它時補在最後。 */
export const FALLBACK_APP = { appId: 'editor', title: '文字編輯器' };

export function openWithItems(info: HandlersResult): OpenWithItem[] {
  const items: OpenWithItem[] = info.handlers.map((h) => ({
    key: h.key,
    appId: h.appId,
    label: ROLE_LABEL[h.role] ? `${h.title}（${ROLE_LABEL[h.role]}）` : h.title,
    fallback: false,
    isDefault: h.key === info.default,
  }));
  if (!items.some((i) => i.appId === FALLBACK_APP.appId)) {
    items.push({ key: FALLBACK_APP.appId, appId: FALLBACK_APP.appId, label: FALLBACK_APP.title, fallback: true, isDefault: false });
  }
  return items;
}

/** 選單上的文字：目前的預設前面加 ✓。 */
export function menuLabel(item: OpenWithItem): string {
  return `${item.isDefault ? '✓ ' : '　'}${item.label}`;
}
