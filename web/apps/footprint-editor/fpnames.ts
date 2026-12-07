// 封裝名稱與標題的規則（D14-8，14-C）。取自 KiCad 10.0.8 的錄製（`dialogs/rec-fplib3.sh`、`rec-fplib4.sh`）。

/** 標題：`[no footprint loaded]`、`*Untitled [Unsaved]`、`庫:封裝`、唯讀庫加 ` [Read Only]`，已修改時前面有 `*`。 */
export function titleOf(s: { loaded: boolean; dirty: boolean; name: string; lib?: string; readOnly?: boolean }): string {
  if (!s.loaded) return '[no footprint loaded] — Footprint Editor';
  const star = s.dirty ? '*' : '';
  if (s.lib === undefined) return `${star}${s.name} [Unsaved] — Footprint Editor`;
  return `${star}${s.lib}:${s.name}${s.readOnly ? ' [Read Only]' : ''} — Footprint Editor`;
}

/**
 * Save Footprint As 的 Name 欄輸入時就擋掉的字元（錄製：輸入 `a/b:c*d?` 得到 `abc*d?`、`p\q"r<s>t|u v` 得到 `pqrst|u v`）：
 * `/ \ : " < >` 不能輸入；`* ? | 空白` 可以（`*` 與 `?` 存檔時在檔名換成 `_`）。
 */
export const NAME_REJECT = /[/\\:"<>]/;

/** 擋掉名稱中不能輸入的字元。 */
export const cleanName = (s: string): string => s.replace(new RegExp(NAME_REJECT.source, 'g'), '');
