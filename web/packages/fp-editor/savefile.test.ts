// KiCad 10.0.8 存檔內容（D14-8）：New Footprint 的預設內容、重新儲存官方封裝時補上的 uuid 與欄位、Save As 的 Value 跟名稱走。
// 固定檔取自 `scripts/kicad10-ui/dialogs/rec-fplib3.sh` 的錄製（uuid 每次不同，比較時遮掉）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FootprintDoc, SList, setHeader } from '@webos/eda-core';
import { corpusRoot, fs, path } from '@webos/eda-core/testing/env';
import { DEFAULT_FOOTPRINT_DEFAULTS } from '@webos/kicad-ui/fp-prefs';
import { newFootprint } from './newfootprint';
import { normalizeLoaded, stampHeader } from './library';

const fx = (n: string): string => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const mask = (t: string): string => t.replace(/\(uuid "[0-9a-f-]{36}"\)/g, '(uuid "·")').replace(/\(uuid "u\d*"\)/g, '(uuid "·")');
let seq = 0;
const fake = (): string => `u${seq++}`;

describe('New Footprint', () => {
  it('matches the file KiCad 10.0.8 writes for a new footprint saved as NEWFP', () => {
    const d = newFootprint('NEWFP', DEFAULT_FOOTPRINT_DEFAULTS, fake);
    expect(mask(d.serialize())).toBe(mask(fx('footprint-new.kicad_mod')));
  });

  it('matches the Untitled.kicad_mod KiCad 10.0.8 writes into the selected library right away', () => {
    expect(mask(newFootprint('Untitled', DEFAULT_FOOTPRINT_DEFAULTS, fake).serialize())).toBe(mask(fx('footprint-untitled.kicad_mod')));
  });

  it('is called Untitled and honors Footprint Defaults (hidden Reference, own Value text, extra text items)', () => {
    const d = newFootprint(undefined, { reference: { show: false, layer: 'F.Fab' }, value: { text: 'VAL', show: true, layer: 'F.SilkS' }, textItems: [{ text: 'A', layer: 'F.Fab' }, { text: 'B', layer: 'B.Fab' }] }, fake);
    expect(d.name).toBe('Untitled');
    const s = d.shape();
    expect(s.reference).toBe('REF**');
    expect(s.value).toBe('VAL');
    const t = d.serialize();
    expect(t).toContain('(property "Reference" "REF**"\n\t\t(at 0 -0.5 0)\n\t\t(unlocked yes)\n\t\t(layer "F.Fab")\n\t\t(hide yes)');
    expect(t).toContain('(fp_text user "A"\n\t\t(at 0 2.5 0)');
    expect(t).toContain('(fp_text user "B"\n\t\t(at 0 4 0)');
  });
});

describe('re-saving a footprint like KiCad 10.0.8', () => {
  /** 把 KiCad 存的檔還原成「官方庫」的樣子：沒有 uuid、沒有 Datasheet/Description、generator 是 kicad-footprint-generator。 */
  function legacy(text: string): FootprintDoc {
    const d = FootprintDoc.parse(text);
    const strip = (n: SList): void => {
      for (let i = n.items.length - 1; i >= 0; i--) {
        const c = n.items[i];
        if (c instanceof SList && (c.head === 'uuid' || (c.head === 'property' && (c.argText(0) === 'Datasheet' || c.argText(0) === 'Description')))) n.items.splice(i, 1);
        else if (c instanceof SList) strip(c);
      }
    };
    strip(d.root);
    setHeader(d.root, 20260206, 'kicad-footprint-generator', '');
    const gv = d.root.child('generator_version');
    if (gv) d.root.items.splice(d.root.items.indexOf(gv), 1);
    return d;
  }

  it('adds uuids and the mandatory Datasheet/Description fields where KiCad puts them', () => {
    const want = fx('footprint-resaved.kicad_mod');
    const d = legacy(want);
    expect(mask(d.serialize())).not.toBe(mask(want));
    expect(normalizeLoaded(d, fake)).toBe(true);
    stampHeader(d);
    expect(mask(d.serialize())).toBe(mask(want));
    // 已經正規化就不再變
    expect(normalizeLoaded(d, fake)).toBe(false);
  });

  it('Save As renames the footprint and its Value follows when the Value was the old name', () => {
    const src = corpusRoot() ? fs.readFileSync(path.join(corpusRoot()!, 'footprints/Capacitor_SMD.pretty/C_0603_1608Metric.kicad_mod'), 'utf8') : undefined;
    if (src === undefined) return;
    const d = FootprintDoc.parse(src);
    normalizeLoaded(d, fake);
    stampHeader(d);
    d.name = 'C_COPY';
    d.setProperty('Value', 'C_COPY');
    expect(mask(d.serialize())).toBe(mask(fx('footprint-saved-as.kicad_mod')));
  });

  it('Save As keeps a Value that differs from the old name (V_TEST with Value SOMETHING saved as V_NEW)', () => {
    const src = corpusRoot() ? fs.readFileSync(path.join(corpusRoot()!, 'footprints/Resistor_SMD.pretty/R_0805_2012Metric.kicad_mod'), 'utf8') : undefined;
    if (src === undefined) return;
    const d = FootprintDoc.parse(src.replace('(property "Value" "R_0805_2012Metric"', '(property "Value" "SOMETHING"'));
    normalizeLoaded(d, fake);
    stampHeader(d);
    d.name = 'V_NEW';
    expect(d.shape().value).toBe('SOMETHING');
    expect(mask(d.serialize())).toBe(mask(fx('footprint-value-kept.kicad_mod')));
  });
});
