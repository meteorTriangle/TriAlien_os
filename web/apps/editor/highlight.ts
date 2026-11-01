// 輕量的語法上色：逐字掃描，辨識註解、字串、數字、關鍵字與標籤。只用於顯示，不做語法分析。

export type TokenClass = '' | 'k' | 's' | 'c' | 'n' | 't' | 'a' | 'h';

export interface Token {
  text: string;
  cls: TokenClass;
}

export interface Lang {
  name: string;
  line?: string[]; // 單行註解開頭
  block?: [string, string][]; // 區塊註解
  quotes?: string; // 字串引號；` 允許跨行
  keywords?: ReadonlySet<string>;
  markup?: boolean; // HTML／XML：辨識 <tag attr="...">
  markdown?: boolean;
}

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean));

const C_LIKE = 'if else for while do switch case default break continue return goto';
const JS_KW = words(
  `${C_LIKE} var let const function class extends new delete typeof instanceof in of this super import export from as async await yield try catch finally throw null undefined true false void static get set interface type enum implements private protected public readonly declare namespace keyof satisfies`,
);
const GO_KW = words(`${C_LIKE} package import func var const type struct interface map chan go defer select range fallthrough nil true false iota`);
const PY_KW = words('if elif else for while break continue return def class import from as with try except finally raise pass lambda yield global nonlocal assert del in is not and or None True False async await match case');
const SH_KW = words('if then else elif fi for while until do done case esac in function return local export readonly unset shift exit break continue select time');
const C_KW = words(
  `${C_LIKE} int char short long float double void unsigned signed const static extern struct union enum typedef sizeof volatile register inline auto bool true false NULL nullptr class public private protected virtual template typename namespace using new delete this throw try catch`,
);
const JAVA_KW = words(`${C_LIKE} class interface enum extends implements new this super import package public private protected static final abstract void int long double float boolean char byte short null true false try catch finally throw throws instanceof var val fun object when is`);
const RS_KW = words(`${C_LIKE} fn let mut const static struct enum trait impl pub use mod crate self Self super match loop move ref as where type unsafe async await dyn true false Some None Ok Err`);
const SQL_KW = words(
  'select from where insert into values update set delete create table drop alter index primary key foreign references join left right inner outer on group by order having limit offset as and or not null is in like between union all distinct case when then else end SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE DROP ALTER INDEX PRIMARY KEY JOIN LEFT RIGHT INNER OUTER ON GROUP BY ORDER HAVING LIMIT OFFSET AS AND OR NOT NULL IS IN LIKE BETWEEN UNION ALL DISTINCT CASE WHEN THEN ELSE END',
);
const CSS_KW = words('important media import keyframes from to supports font-face');
const LIT = words('true false null');

const LANGS: Record<string, Lang> = {
  js: { name: 'JavaScript', line: ['//'], block: [['/*', '*/']], quotes: `"'\``, keywords: JS_KW },
  go: { name: 'Go', line: ['//'], block: [['/*', '*/']], quotes: '"\'`', keywords: GO_KW },
  py: { name: 'Python', line: ['#'], quotes: `"'`, keywords: PY_KW },
  sh: { name: 'Shell', line: ['#'], quotes: `"'`, keywords: SH_KW },
  c: { name: 'C/C++', line: ['//'], block: [['/*', '*/']], quotes: `"'`, keywords: C_KW },
  java: { name: 'Java/Kotlin/C#', line: ['//'], block: [['/*', '*/']], quotes: `"'`, keywords: JAVA_KW },
  rs: { name: 'Rust', line: ['//'], block: [['/*', '*/']], quotes: '"', keywords: RS_KW },
  sql: { name: 'SQL', line: ['--'], block: [['/*', '*/']], quotes: `'"`, keywords: SQL_KW },
  css: { name: 'CSS', block: [['/*', '*/']], quotes: `"'`, keywords: CSS_KW },
  json: { name: 'JSON', line: ['//'], block: [['/*', '*/']], quotes: '"', keywords: LIT },
  yaml: { name: 'YAML', line: ['#'], quotes: `"'`, keywords: LIT },
  ini: { name: 'INI/TOML', line: ['#', ';'], quotes: `"'`, keywords: LIT },
  html: { name: 'HTML/XML', block: [['<!--', '-->']], quotes: `"'`, markup: true },
  md: { name: 'Markdown', markdown: true },
};

const BY_EXT: Record<string, string> = {
  '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.ts': 'js', '.tsx': 'js', '.jsx': 'js', '.vue': 'html',
  '.go': 'go', '.py': 'py', '.rb': 'py', '.sh': 'sh', '.bash': 'sh', '.zsh': 'sh', '.fish': 'sh', '.env': 'sh', '.mk': 'sh', '.ps1': 'sh',
  '.c': 'c', '.h': 'c', '.cc': 'c', '.cpp': 'c', '.hpp': 'c', '.proto': 'c', '.php': 'c',
  '.java': 'java', '.kt': 'java', '.cs': 'java', '.rs': 'rs', '.sql': 'sql', '.lua': 'sql',
  '.css': 'css', '.scss': 'css', '.json': 'json', '.jsonc': 'json', '.yaml': 'yaml', '.yml': 'yaml',
  '.toml': 'ini', '.ini': 'ini', '.cfg': 'ini', '.conf': 'ini',
  '.html': 'html', '.htm': 'html', '.xml': 'html', '.svg': 'html', '.md': 'md', '.markdown': 'md',
};

/** 依檔名決定語言；未知時回傳 null（不上色）。 */
export function langFor(name: string): Lang | null {
  const base = name.slice(name.lastIndexOf('/') + 1);
  if (/^(Makefile|GNUmakefile|Dockerfile|\.bashrc|\.profile|\.zshrc)$/.test(base)) return LANGS.sh;
  const i = base.lastIndexOf('.');
  const key = i >= 0 ? BY_EXT[base.slice(i).toLowerCase()] : undefined;
  return key ? LANGS[key] : null;
}

const isIdStart = (c: string) => /[A-Za-z_$@]/.test(c);
const isId = (c: string) => /[\w$-]/.test(c);

class Out {
  readonly tokens: Token[] = [];
  push(text: string, cls: TokenClass) {
    if (!text) return;
    const last = this.tokens[this.tokens.length - 1];
    if (last && last.cls === cls) last.text += text;
    else this.tokens.push({ text, cls });
  }
}

/** 把文字切成上色用的片段。所有片段串接起來等於原文。 */
export function tokenize(text: string, lang: Lang): Token[] {
  if (lang.markdown) return tokenizeMarkdown(text);
  const out = new Out();
  const n = text.length;
  let i = 0;
  let inTag = false;
  while (i < n) {
    const ch = text[i];
    // 區塊註解
    const blk = lang.block?.find(([open]) => text.startsWith(open, i));
    if (blk) {
      const end = text.indexOf(blk[1], i + blk[0].length);
      const j = end < 0 ? n : end + blk[1].length;
      out.push(text.slice(i, j), 'c');
      i = j;
      continue;
    }
    // 單行註解（標籤內不算）
    if (!inTag && lang.line?.some((p) => text.startsWith(p, i) && (p !== '#' || i === 0 || /\s/.test(text[i - 1])))) {
      const end = text.indexOf('\n', i);
      const j = end < 0 ? n : end;
      out.push(text.slice(i, j), 'c');
      i = j;
      continue;
    }
    if (lang.markup) {
      if (!inTag && ch === '<' && /[A-Za-z/!?]/.test(text[i + 1] ?? '')) {
        let j = i + 1;
        while (j < n && /[\w:/!?.-]/.test(text[j])) j++;
        out.push(text.slice(i, j), 't');
        i = j;
        inTag = true;
        continue;
      }
      if (inTag && (ch === '>' || text.startsWith('/>', i))) {
        const j = ch === '>' ? i + 1 : i + 2;
        out.push(text.slice(i, j), 't');
        i = j;
        inTag = false;
        continue;
      }
      if (inTag && isIdStart(ch)) {
        let j = i + 1;
        while (j < n && isId(text[j])) j++;
        out.push(text.slice(i, j), 'a');
        i = j;
        continue;
      }
      if (!inTag) {
        out.push(ch, '');
        i++;
        continue;
      }
    }
    // 字串
    if (lang.quotes?.includes(ch)) {
      let j = i + 1;
      while (j < n) {
        const c = text[j];
        if (c === '\\' && ch !== '`') {
          j += 2;
          continue;
        }
        if (c === ch) {
          j++;
          break;
        }
        if (c === '\n' && ch !== '`') break;
        j++;
      }
      j = Math.min(j, n);
      out.push(text.slice(i, j), 's');
      i = j;
      continue;
    }
    // 數字
    if (/\d/.test(ch) && (i === 0 || !/[\w$]/.test(text[i - 1]))) {
      let j = i + 1;
      while (j < n && /[\w.]/.test(text[j])) j++;
      out.push(text.slice(i, j), 'n');
      i = j;
      continue;
    }
    // 識別字／關鍵字
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(text[j])) j++;
      const w = text.slice(i, j);
      out.push(w, lang.keywords?.has(w) ? 'k' : '');
      i = j;
      continue;
    }
    out.push(ch, '');
    i++;
  }
  return out.tokens;
}

function tokenizeMarkdown(text: string): Token[] {
  const out = new Out();
  let fence = false;
  const lines = text.split('\n');
  lines.forEach((line, idx) => {
    const nl = idx < lines.length - 1 ? '\n' : '';
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      out.push(line + nl, 's');
      return;
    }
    if (fence) {
      out.push(line + nl, 's');
      return;
    }
    if (/^#{1,6}\s/.test(line)) {
      out.push(line, 'h');
      out.push(nl, '');
      return;
    }
    if (/^\s*([-*+]|\d+\.)\s/.test(line)) {
      const m = /^\s*([-*+]|\d+\.)/.exec(line)!;
      out.push(m[0], 'k');
      line = line.slice(m[0].length);
    } else if (/^\s*>/.test(line)) {
      out.push(line + nl, 'c');
      return;
    }
    // 行內 `code`
    const parts = line.split(/(`[^`]*`)/);
    for (const p of parts) out.push(p, p.startsWith('`') && p.endsWith('`') && p.length > 1 ? 's' : '');
    out.push(nl, '');
  });
  return out.tokens;
}
