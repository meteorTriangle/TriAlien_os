// App 的使用者設定：嵌入殼層時用使用者專屬的設定（與殼層、其他 App 共用 localStorage 中的同一份，其他視窗修改時即時同步）；
// 單獨開啟（開發預覽）或讀不到使用者時用匿名設定。同時依 ui.theme 設定淺色／深色主題。
import { MemoryStorage, Settings, Theme, settingsStorageKey, type StorageLike } from '@webos/settings';
import type { WebOS } from '../../src/sdk/client';

async function currentUser(webos: WebOS): Promise<string> {
  if (!webos.embedded) return 'anonymous';
  try {
    const me = await Promise.race([webos.me(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))]);
    return me.user_id;
  } catch {
    return 'anonymous';
  }
}

function storage(): StorageLike {
  try {
    return localStorage;
  } catch {
    return new MemoryStorage();
  }
}

export async function openUserSettings(webos: WebOS): Promise<Settings> {
  const settings = new Settings({ storage: storage(), storageKey: settingsStorageKey(await currentUser(webos)) });
  settings.watch(window);
  // 主題（ui.theme：auto／light／dark）寫在 <html data-theme>；殼層與各 App 共用同一份設定，改了即時同步
  new Theme(settings, { root: document.documentElement, matchMedia: (q) => matchMedia(q) });
  return settings;
}
