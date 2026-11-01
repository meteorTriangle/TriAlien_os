// 測試用夾具：產生 144 腳 LQFP MCU 的腳位表文字。
export interface McuOptions {
  pins?: number;
  /** true：含 Side／Unit／Alt 欄位的 TSV（有標題列）；false：只有「編號 名稱 類型」的空白分隔文字（無標題列）。 */
  full?: boolean;
}

const PORT_UNIT: Record<string, number> = { A: 1, B: 1, C: 2, D: 2, E: 3, F: 3, G: 3, H: 3, I: 3 };

/** 回傳 `{ text, expectedPins }`。腳位名稱與編號皆唯一（電源腳加編號後綴）。 */
export function mcuPinList(o: McuOptions = {}): { text: string; count: number; powerCount: number } {
  const n = o.pins ?? 144;
  const full = o.full ?? true;
  const lines: string[] = [];
  if (full) lines.push(['Pin', 'Name', 'Type', 'Side', 'Unit', 'Alternate'].join('\t'));
  let gpio = 0;
  let power = 0;
  for (let i = 1; i <= n; i++) {
    let name: string;
    let type: string;
    let side = '';
    let unit = '';
    let alt = '';
    if (i === 1) {
      name = 'VBAT';
      type = 'power';
      unit = '4';
    } else if (i === 2) {
      name = 'NRST';
      type = 'input';
      side = 'left';
      unit = '1';
    } else if (i === 3) {
      name = 'BOOT0';
      type = 'input';
      side = 'left';
      unit = '1';
    } else if (i % 9 === 0) {
      power++;
      const gnd = power % 2 === 0;
      name = `${gnd ? 'VSS' : 'VDD'}_${power}`;
      type = 'power';
      unit = '4';
    } else {
      const port = String.fromCharCode(65 + Math.floor(gpio / 16));
      name = `P${port}${gpio % 16}`;
      type = 'io';
      unit = String(PORT_UNIT[port] ?? 3);
      alt = `TIM${(gpio % 8) + 1}_CH${(gpio % 4) + 1}|USART${(gpio % 5) + 1}_TX`;
      gpio++;
    }
    lines.push(full ? [String(i), name, type, side, unit, alt].join('\t') : `${i} ${name} ${type}`);
  }
  return { text: lines.join('\n') + '\n', count: n, powerCount: power + 1 };
}
