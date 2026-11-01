// 把 API／SDK 的英文錯誤訊息轉成給使用者看的中文。

const KINDS: [string, string][] = [
  ['file already exists', '檔案已存在'],
  ['already exists', '已存在'],
  ['not found', '找不到'],
  ['permission denied', '權限不足'],
  ['path escapes volume', '權限不足'],
  ['invalid path', '路徑無效'],
  ['invalid argument', '參數無效'],
  ['unknown volume', '未知的磁碟區'],
  ['is a directory', '這是資料夾'],
  ['not a directory', '不是資料夾'],
  ['unsupported file type', '不支援的檔案類型'],
  ['i/o error', '讀寫錯誤'],
  ['file too large', '檔案太大'],
  ['file type not allowed', '不允許的檔案類型'],
  ['canceled', '已取消'],
  ['network error', '網路錯誤'],
  ['service unavailable', '服務暫時無法使用'],
  ['timeout', '逾時'],
  ['internal error', '伺服器內部錯誤'],
  ['unauthorized', '登入已過期'],
  ['not running inside WebOS', '請從 WebOS 桌面開啟'],
];

function rawMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  return '';
}

/** VFS 錯誤格式：`op "path": kind`。 */
const PATH_ERR = /^[a-z]+ ("(?:[^"\\]|\\.)*"): (.+)$/;

export function errorText(e: unknown): string {
  const msg = rawMessage(e);
  const m = PATH_ERR.exec(msg);
  if (m) {
    let path = m[1];
    try {
      path = JSON.parse(m[1]) as string;
    } catch {
      // 保留原字串
    }
    return `「${path}」${translate(m[2])}`;
  }
  return translate(msg) || '發生錯誤';
}

function translate(kind: string): string {
  for (const [k, v] of KINDS) if (kind === k) return v;
  return kind;
}

/** 是否為「目標已存在」錯誤（可詢問使用者是否覆寫）。 */
export function isConflict(e: unknown): boolean {
  return /already exists$/.test(rawMessage(e));
}

export function isCanceled(e: unknown): boolean {
  return rawMessage(e) === 'canceled';
}
