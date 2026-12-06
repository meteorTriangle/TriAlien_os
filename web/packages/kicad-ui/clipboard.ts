// 系統剪貼簿。`navigator.clipboard` 只在安全環境（https、localhost）可用，而且讀取要使用者授權；
// 區網用 http 開啟時它是 undefined，所以寫入退回 `execCommand('copy')`，讀取靠瀏覽器自己送出的 `paste` 事件
// （鍵盤 Ctrl+V 不需要任何授權，見 `ActionManager` 的 `nativeClipboard`）。

/** 寫入系統剪貼簿；回傳是否成功。必須在使用者操作（按鍵、點擊）中呼叫。 */
export async function writeClipboardText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 權限被拒：試舊方法
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  const prev = document.activeElement as HTMLElement | null;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  prev?.focus?.();
  return ok;
}

/** 讀取系統剪貼簿；不可用或被拒絕時回傳 null。 */
export async function readClipboardText(): Promise<string | null> {
  try {
    return (await navigator.clipboard?.readText()) ?? null;
  } catch {
    return null;
  }
}

/** 事件目標是不是文字輸入（這時 copy／paste 事件交給瀏覽器原本的行為）。 */
export function isTextInput(t: EventTarget | null): boolean {
  const e = t as HTMLElement | null;
  const tag = e?.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!e?.isContentEditable;
}
