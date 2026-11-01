// 依副檔名判斷檔案類型。媒體副檔名必須與 Gateway 的 inline 白名單（cmd/gateway/fs.go inlineTypes）一致。

/** 回傳小寫副檔名（含點）；沒有副檔名或是隱藏檔（.bashrc）時回傳空字串。 */
export function extOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i).toLowerCase() : '';
}

export type MediaKind = 'image' | 'video' | 'audio';

export const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico'];
export const VIDEO_EXTS = ['.mp4', '.m4v', '.webm', '.ogv', '.mov', '.mkv'];
export const AUDIO_EXTS = ['.mp3', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.flac', '.weba'];

/** 文字編輯器預設開啟的副檔名。 */
export const TEXT_EXTS = [
  '.txt', '.md', '.markdown', '.log', '.csv', '.tsv', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.env',
  '.xml', '.html', '.htm', '.css', '.scss', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.go', '.mod', '.sum', '.py', '.rb',
  '.rs', '.c', '.h', '.cc', '.cpp', '.hpp', '.java', '.kt', '.cs', '.php', '.lua', '.sh', '.bash', '.zsh', '.fish', '.ps1', '.bat',
  '.sql', '.proto', '.svg', '.tex', '.mk', '.srt', '.vtt',
];

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.m4v': 'video/x-m4v', '.webm': 'video/webm', '.ogv': 'video/ogg', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/opus', '.wav': 'audio/wav', '.flac': 'audio/flac', '.weba': 'audio/webm',
};

/** 由副檔名推測的 MIME 類型（只涵蓋 Gateway inline 白名單中的媒體）；未知時回傳空字串。 */
export function mimeOf(path: string): string {
  return MIME_BY_EXT[extOf(path)] ?? '';
}

export function mediaKind(path: string): MediaKind | null {
  const e = extOf(path);
  if (IMAGE_EXTS.includes(e)) return 'image';
  if (VIDEO_EXTS.includes(e)) return 'video';
  if (AUDIO_EXTS.includes(e)) return 'audio';
  return null;
}

export function isText(path: string): boolean {
  return TEXT_EXTS.includes(extOf(path));
}

/** 清單中使用的圖示。 */
export function fileIcon(path: string, isDir: boolean): string {
  if (isDir) return '📁';
  switch (mediaKind(path)) {
    case 'image':
      return '🖼️';
    case 'video':
      return '🎬';
    case 'audio':
      return '🎵';
  }
  const e = extOf(path);
  if (['.zip', '.tar', '.gz', '.tgz', '.xz', '.bz2', '.7z', '.rar', '.zst'].includes(e)) return '🗜️';
  if (e === '.pdf') return '📕';
  if (isText(path)) return '📄';
  return '📦';
}
