import { describe, expect, it } from 'vitest';
import { VariantManager } from './variants';

describe('VariantManager', () => {
  it('manages design variants and resolves symbol overrides', () => {
    const vm = new VariantManager();
    vm.add('EU');
    vm.add('US');
    vm.setOverride('EU', 'R1', { value: '10k', dnp: false });
    vm.setOverride('US', 'R1', { dnp: true, excludeFromBom: true });

    const base = { ref: 'R1', value: '4.7k', dnp: false, excludeFromBom: false };
    expect(vm.resolveSymbol(base)).toEqual(base);

    vm.setActive('EU');
    expect(vm.resolveSymbol(base).value).toBe('10k');

    vm.setActive('US');
    const us = vm.resolveSymbol(base);
    expect(us.dnp).toBe(true);
    expect(us.excludeFromBom).toBe(true);
  });
});
