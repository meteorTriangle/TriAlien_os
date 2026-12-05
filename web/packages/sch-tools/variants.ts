// 【v10】設計變體（Variants）：同一張原理圖的多個版本，可覆寫元件的 DNP、BOM、電路板旗標與欄位值。

export interface VariantOverride {
  dnp?: boolean;
  excludeFromBom?: boolean;
  excludeFromBoard?: boolean;
  value?: string;
  fields?: Record<string, string>;
}

export interface DesignVariant {
  name: string;
  /** reference -> 該變體的覆寫設定 */
  overrides: Record<string, VariantOverride>;
}

export class VariantManager {
  private variants = new Map<string, DesignVariant>();
  active = '';

  constructor(initial: readonly DesignVariant[] = []) {
    for (const v of initial) this.variants.set(v.name, { name: v.name, overrides: { ...v.overrides } });
  }

  list(): DesignVariant[] {
    return [...this.variants.values()];
  }

  add(name: string): DesignVariant {
    const clean = name.trim();
    if (!clean) throw new Error('variant name cannot be empty');
    if (this.variants.has(clean)) throw new Error(`variant already exists: ${clean}`);
    const v: DesignVariant = { name: clean, overrides: {} };
    this.variants.set(clean, v);
    return v;
  }

  remove(name: string): void {
    this.variants.delete(name);
    if (this.active === name) this.active = '';
  }

  setActive(name: string): void {
    if (name !== '' && !this.variants.has(name)) throw new Error(`unknown variant: ${name}`);
    this.active = name;
  }

  setOverride(variantName: string, ref: string, override: VariantOverride): void {
    const v = this.variants.get(variantName);
    if (!v) throw new Error(`unknown variant: ${variantName}`);
    v.overrides[ref] = { ...v.overrides[ref], ...override };
  }

  overrideFor(ref: string, variantName = this.active): VariantOverride | undefined {
    if (!variantName) return undefined;
    return this.variants.get(variantName)?.overrides[ref];
  }

  /** 套用變體覆寫到元件屬性，回傳合併後的結果。 */
  resolveSymbol<T extends { ref: string; value: string; dnp?: boolean; excludeFromBom?: boolean; excludeFromBoard?: boolean }>(
    sym: T,
    variantName = this.active,
  ): T {
    const ov = this.overrideFor(sym.ref, variantName);
    if (!ov) return sym;
    return {
      ...sym,
      value: ov.value ?? sym.value,
      dnp: ov.dnp ?? sym.dnp,
      excludeFromBom: ov.excludeFromBom ?? sym.excludeFromBom,
      excludeFromBoard: ov.excludeFromBoard ?? sym.excludeFromBoard,
    };
  }
}
