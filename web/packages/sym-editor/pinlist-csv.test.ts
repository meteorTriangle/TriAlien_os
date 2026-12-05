import { describe, expect, it } from 'vitest';
import { exportPinsCsv, parsePinList } from './pinlist';

describe('exportPinsCsv', () => {
  it('round-trips pin rows through CSV export and parsePinList', () => {
    const csv = exportPinsCsv([
      { number: '1', name: 'VCC,IN', type: 'power_in', side: 'top', unit: 1, style: 'line', hidden: false, alternates: ['VREF'] },
      { number: '2', name: 'CLK', type: 'input', side: 'left', unit: 1, style: 'clock', hidden: true },
    ]);
    const parsed = parsePinList(csv);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.name).toBe('VCC,IN');
    expect(parsed.rows[0]?.type).toBe('power_in');
    expect(parsed.rows[0]?.alternates).toEqual(['VREF']);
    expect(parsed.rows[1]?.style).toBe('clock');
    expect(parsed.rows[1]?.hidden).toBe(true);
  });
});
