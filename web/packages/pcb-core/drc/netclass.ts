// 網路類別（15-F）：.kicad_pro 的 net_settings（classes、netclass_patterns、netclass_assignments）。
// 一個網路可以屬於多個類別：依優先權（數字小者優先，Default 最後）逐欄取第一個有設定的值，沒有就用 Default。
import { wildcardMatch } from './expr';

export interface NetClassDef {
  name: string;
  priority: number;
  clearance?: number;
  trackWidth?: number;
  viaDiameter?: number;
  viaDrill?: number;
  uviaDiameter?: number;
  uviaDrill?: number;
  diffPairWidth?: number;
  diffPairGap?: number;
}

type Field = Exclude<keyof NetClassDef, 'name' | 'priority'>;

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const regexCache = new Map<string, RegExp | null>();
/** 整串符合的正規表示式（不合法的樣式不算）。 */
function regexMatch(pattern: string, s: string): boolean {
  let re = regexCache.get(pattern);
  if (re === undefined) {
    try {
      re = new RegExp(`^(?:${pattern})$`);
    } catch {
      re = null;
    }
    regexCache.set(pattern, re);
  }
  return !!re && re.test(s);
}

export class NetClasses {
  readonly classes = new Map<string, NetClassDef>();
  readonly default: NetClassDef;
  private readonly assign: Record<string, string | string[]>;
  private readonly patterns: { cls: string; pattern: string }[];
  private readonly cache = new Map<string, NetClassDef[]>();

  constructor(project?: unknown) {
    const ns = ((project as { net_settings?: Record<string, unknown> } | undefined)?.net_settings ?? {}) as Record<string, unknown>;
    for (const c of (Array.isArray(ns.classes) ? ns.classes : []) as Record<string, unknown>[]) {
      if (typeof c.name !== 'string') continue;
      this.classes.set(c.name, {
        name: c.name,
        priority: num(c.priority) ?? (c.name === 'Default' ? 2147483647 : 0),
        clearance: num(c.clearance),
        trackWidth: num(c.track_width),
        viaDiameter: num(c.via_diameter),
        viaDrill: num(c.via_drill),
        uviaDiameter: num(c.microvia_diameter),
        uviaDrill: num(c.microvia_drill),
        diffPairWidth: num(c.diff_pair_width),
        diffPairGap: num(c.diff_pair_gap),
      });
    }
    // 沒有 Default 時用 KiCad 新專案的值
    this.default = this.classes.get('Default') ?? { name: 'Default', priority: 2147483647, clearance: 0.2, trackWidth: 0.2, viaDiameter: 0.6, viaDrill: 0.3, uviaDiameter: 0.3, uviaDrill: 0.1, diffPairWidth: 0.2, diffPairGap: 0.25 };
    this.assign = (ns.netclass_assignments ?? {}) as Record<string, string | string[]>;
    this.patterns = ((Array.isArray(ns.netclass_patterns) ? ns.netclass_patterns : []) as { netclass?: unknown; pattern?: unknown }[])
      .filter((q): q is { netclass: string; pattern: string } => typeof q.netclass === 'string' && typeof q.pattern === 'string')
      .map((q) => ({ cls: q.netclass, pattern: q.pattern }));
  }

  /** 網路所屬的類別（依優先權；沒有指定時只有 Default）。 */
  of(net: string | undefined): NetClassDef[] {
    if (!net) return [this.default];
    let v = this.cache.get(net);
    if (v) return v;
    const names = new Set<string>();
    const a = this.assign[net];
    for (const n of Array.isArray(a) ? a : a ? [a] : []) names.add(n);
    // 樣式比對分大小寫（實驗 dp：`/PCIe-A` 不屬於 `/*PCIE*`；規則運算式的 == 不分，同實驗的 rule 'ci'）；
    // 萬用字元或整串正規表示式符合都算（tinytapeout 的 `.*out\d+`、`in\d+`：out7 屬於 ioout）
    for (const q of this.patterns) if (wildcardMatch(q.pattern, net, true) || regexMatch(q.pattern, net)) names.add(q.cls);
    v = [...names].map((n) => this.classes.get(n)).filter((c): c is NetClassDef => !!c && c.name !== 'Default');
    v.sort((x, y) => x.priority - y.priority);
    if (v.length === 0) v = [this.default];
    this.cache.set(net, v);
    return v;
  }

  /** 條件式裡的 A.NetClass：一個類別就是它的名稱，多個以逗號接起來（推定）。 */
  nameOf(net: string | undefined): string {
    return this.of(net)
      .map((c) => c.name)
      .join(',');
  }

  /** 欄位值與提供它的類別（依優先權第一個有設定的，最後是 Default）。 */
  field(net: string | undefined, f: Field): { value: number; cls: NetClassDef } | undefined {
    for (const c of this.of(net)) {
      const v = c[f];
      if (v !== undefined) return { value: v, cls: c };
    }
    const d = this.default[f];
    return d !== undefined ? { value: d, cls: this.default } : undefined;
  }
}
