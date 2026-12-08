// 封裝精靈（File › Create Footprint…，14-E）。順序同 KiCad 10.0.8 的 Footprint Generators 對話框：
// 第 1–11 列見錄影 fpwiz-open；12–16 列在錄影裡要捲動才看得到，依外掛載入順序（容器內 plugins 目錄的
// 目錄順序，前 11 列與錄影一致）推定為 BGA、QFP、FPC、ScrollWheel、Touch Slider。
import type { FootprintWizard } from './framework';
import { qrWizard, uss39Wizard } from './barcode';
import { circularPadArrayWizard } from './circular';
import { fpcWizard, micromatchWizard } from './connectors';
import { bgaRow, bgaWizard, qfnWizard, qfpWizard } from './quad';
import { scrollWheelWizard } from './scrollwheel';
import { demoArcWizard, mutualcapButtonWizard, touchSliderWizard } from './touch';
import { sdipWizard, soicWizard, zipWizard, zoicWizard } from './rows';

export * from './framework';
export { qrWizard, uss39Wizard };
export { circularPadArrayWizard, demoArcWizard, fpcWizard, micromatchWizard, mutualcapButtonWizard, scrollWheelWizard, touchSliderWizard };
export { bgaRow, bgaWizard, qfnWizard, qfpWizard, sdipWizard, soicWizard, zipWizard, zoicWizard };

export const WIZARDS: readonly FootprintWizard[] = [
  circularPadArrayWizard,
  micromatchWizard,
  qfnWizard,
  mutualcapButtonWizard,
  uss39Wizard,
  demoArcWizard,
  qrWizard,
  sdipWizard,
  soicWizard,
  zipWizard,
  zoicWizard,
  bgaWizard,
  qfpWizard,
  fpcWizard,
  scrollWheelWizard,
  touchSliderWizard,
];

/** 跑精靈前要先準備的資源（ScrollWheel 要載入 Clipper2 WASM）。 */
export async function prepareWizards(ws: readonly FootprintWizard[] = WIZARDS): Promise<void> {
  for (const w of ws) await w.prepare?.();
}
