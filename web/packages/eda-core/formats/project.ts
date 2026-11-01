import { isJsonObject, jsonGet, jsonSet, parseJson, serializeJson, toJson, type JsonObject, type JsonValue } from './json';
import { ParseError } from '../sexpr/types';

/** `.kicad_pro`（JSON）。保留未知 key 與順序；新 key 加在尾端。 */
export class ProjectDoc {
  constructor(readonly root: JsonObject) {}

  static parse(text: string): ProjectDoc {
    const v = parseJson(text);
    if (!isJsonObject(v)) throw new ParseError('project file root must be an object', 1, 1, 0);
    return new ProjectDoc(v);
  }

  /** 全新專案（`meta.version` 3 為 KiCad 10 使用的版本）。 */
  static create(filename: string): ProjectDoc {
    const r: JsonObject = new Map();
    const p = new ProjectDoc(r);
    p.set(['board', 'design_settings', 'defaults'], new Map());
    p.set(['boards'], []);
    p.set(['libraries', 'pinned_footprint_libs'], []);
    p.set(['libraries', 'pinned_symbol_libs'], []);
    p.set(['meta', 'filename'], filename);
    p.set(['meta', 'version'], 3);
    p.set(['net_settings', 'classes'], []);
    p.set(['net_settings', 'meta', 'version'], 0);
    p.set(['sheets'], []);
    p.set(['text_variables'], new Map());
    return p;
  }

  get(...path: string[]): JsonValue | undefined {
    return jsonGet(this.root, ...path);
  }

  /** 沿路徑寫入（缺少的中間物件自動建立）；值可為一般 JS 值。 */
  set(path: string[], value: unknown): void {
    jsonSet(this.root, path, toJson(value));
  }

  delete(...path: string[]): boolean {
    const parent = path.length > 1 ? jsonGet(this.root, ...path.slice(0, -1)) : this.root;
    return parent instanceof Map ? parent.delete(path[path.length - 1]!) : false;
  }

  get filename(): string {
    const f = this.get('meta', 'filename');
    return typeof f === 'string' ? f : '';
  }

  get version(): number {
    const v = this.get('meta', 'version');
    return typeof v === 'number' ? v : 0;
  }

  /** `text_variables`：名稱 → 值。 */
  textVariables(): Map<string, string> {
    const m = new Map<string, string>();
    const tv = this.get('text_variables');
    if (tv instanceof Map) for (const [k, v] of tv) if (typeof v === 'string') m.set(k, v);
    return m;
  }

  setTextVariable(name: string, value: string): void {
    this.set(['text_variables', name], value);
  }

  /** `[uuid, 名稱]` 配對（階層圖紙）。 */
  sheets(): { uuid: string; name: string }[] {
    const s = this.get('sheets');
    if (!Array.isArray(s)) return [];
    return s.flatMap((e) => (Array.isArray(e) && typeof e[0] === 'string' ? [{ uuid: e[0], name: typeof e[1] === 'string' ? e[1] : '' }] : []));
  }

  serialize(): string {
    return serializeJson(this.root);
  }
}
