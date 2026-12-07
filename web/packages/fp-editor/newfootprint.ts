// File › New Footprint（D14-8，14-C）：KiCad 10.0.8 產生 Untitled，儲存時 Value 跟著名稱。內容、位置與厚度逐字取自錄製檔
// （`fixtures/footprint-new.kicad_mod`）：Reference 在 (0,-0.5)、Value 在 (0,1)、預設文字項目從 (0,2.5) 往下每項 1.5 mm；
// Datasheet、Description 隱藏在 (0,0)；`(attr smd)`；`duplicate_pad_numbers_are_jumpers no`。
import { FootprintDoc, newUuid, quote } from '@webos/eda-core';

/** 結構上相容 `kicad-ui` 的 `FootprintDefaults`（Preferences › Footprint Editor › Footprint Defaults）。 */
export interface NewFootprintDefaults {
  reference: { show: boolean; layer: string };
  value: { text: string; show: boolean; layer: string };
  textItems: readonly { text: string; layer: string }[];
}

export const NEW_FOOTPRINT_NAME = 'Untitled';

const TEXT_STEP = 1.5;

export function newFootprint(name: string = NEW_FOOTPRINT_NAME, d: NewFootprintDefaults, uuid: () => string = newUuid): FootprintDoc {
  const effects = (thickness: number): string => `\t\t(effects\n\t\t\t(font\n\t\t\t\t(size 1 1)\n\t\t\t\t(thickness ${thickness})\n\t\t\t)\n\t\t)\n`;
  const prop = (key: string, value: string, y: number, layer: string, hide: boolean, thickness: number): string =>
    `\t(property ${quote(key)} ${quote(value)}\n\t\t(at 0 ${y} 0)\n\t\t(unlocked yes)\n\t\t(layer ${quote(layer)})\n${hide ? '\t\t(hide yes)\n' : ''}\t\t(uuid ${quote(uuid())})\n${effects(thickness)}\t)\n`;
  let t = `(footprint ${quote(name)}\n\t(version 20260206)\n\t(generator "pcbnew")\n\t(generator_version "10.0")\n\t(layer "F.Cu")\n`;
  t += prop('Reference', 'REF**', -0.5, d.reference.layer, !d.reference.show, 0.1);
  t += prop('Value', d.value.text || name, 1, d.value.layer, !d.value.show, 0.15);
  t += prop('Datasheet', '', 0, 'F.Fab', true, 0.15);
  t += prop('Description', '', 0, 'F.Fab', true, 0.15);
  t += '\t(attr smd)\n\t(duplicate_pad_numbers_are_jumpers no)\n';
  d.textItems.forEach((it, i) => {
    t += `\t(fp_text user ${quote(it.text)}\n\t\t(at 0 ${2.5 + i * TEXT_STEP} 0)\n\t\t(unlocked yes)\n\t\t(layer ${quote(it.layer)})\n\t\t(uuid ${quote(uuid())})\n${effects(0.15)}\t)\n`;
  });
  t += '\t(embedded_fonts no)\n)\n';
  return FootprintDoc.parse(t);
}
