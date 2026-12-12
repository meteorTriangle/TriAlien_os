// 差分對線頭（16-J）的邊界情況；整條的行為由 route.oracle.test.ts 照 KiCad 的錄製比對。
import { describe, expect, it } from 'vitest';
import { dpHead, type DpAnchor } from './diff-pair';
import { dropTiny } from './route-tool';

describe('dpHead', () => {
  // 16-N：瀏覽器送的小數座標有 nm 級誤差，游標離軸 1 nm 時原本多一段極短的斜線，偏移後 P 線往 N 折、間距只剩 0.139 mm
  it('游標離軸不到 0.1 µm 時不留極短的一段', () => {
    const a: DpAnchor = { p: { x: 100, y: 99.81 }, n: { x: 100, y: 100.19 }, fan: 0 };
    const dims = { width: 0.13, gap: 0.25, viaPitch: null };
    const base = dpHead(a, { x: 90, y: 100 }, dims, 'mitred45');
    for (const dy of [1e-6, -1e-6, 5e-5]) {
      const h = dpHead(a, { x: 90, y: 100 + dy }, dims, 'mitred45');
      expect(h.p.length).toBe(base.p.length);
      expect(h.n.length).toBe(base.n.length);
      h.p.forEach((q, i) => expect(Math.hypot(q.x - base.p[i]!.x, q.y - base.p[i]!.y)).toBeLessThan(1e-4));
      h.n.forEach((q, i) => expect(Math.hypot(q.x - base.n[i]!.x, q.y - base.n[i]!.y)).toBeLessThan(1e-4));
    }
    // 離軸 1 µm 以上照常畫兩段
    expect(dpHead(a, { x: 90, y: 100.001 }, dims, 'mitred45').p.length).toBeGreaterThan(base.p.length);
  });
});

describe('dropTiny', () => {
  // 16-N：偏移線的轉角與過孔那段各算一次，取整到 nm 後差 1 nm，存檔多一段 1 nm 的走線
  it('拿掉中間離前一點不到 10 nm 的點，兩端照原樣', () => {
    const a = { x: 0, y: 0 };
    const k = { x: 1.854335, y: -1.311213 };
    const k2 = { x: 1.854334, y: -1.311213 };
    const v = { x: 1.854334, y: -1.084939 };
    expect(dropTiny([a, k, k2, v])).toEqual([a, k, v]);
    // 最後一點離前一點太近時用最後一點（過孔的位置）取代前一點
    expect(dropTiny([a, k, k2])).toEqual([a, k2]);
    expect(dropTiny([a, { x: 5e-6, y: 0 }])).toEqual([a, { x: 5e-6, y: 0 }]);
  });
});
