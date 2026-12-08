import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './cache';
import { sha256 } from './sha256';

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
// 參考值：Node 內建的 WebCrypto
const ref = async (b: Uint8Array): Promise<string> => hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>)));
const bytes = (n: number, seed = 1): Uint8Array => {
  const out = new Uint8Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
};

describe('sha256（純 TS 備援）', () => {
  it('標準測試向量', async () => {
    expect(hex(await sha256(new Uint8Array()))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(hex(await sha256(new TextEncoder().encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hex(await sha256(new TextEncoder().encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('補位邊界附近的長度與 Node 相同', async () => {
    for (const n of [1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000, 4097]) {
      const b = bytes(n, n);
      expect(hex(await sha256(b)), `n=${n}`).toBe(await ref(b));
    }
  });

  it('大檔分段讓出執行緒，結果不變', async () => {
    const b = bytes(3 * 1024 * 1024 + 17);
    expect(hex(await sha256(b, 64 * 1024))).toBe(await ref(b));
    expect(hex(await sha256(b, 0))).toBe(await ref(b));
  });
});

describe('sha256Hex 在沒有 crypto.subtle 的環境（http 的區網位址）', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('改用備援，結果與 WebCrypto 相同', async () => {
    const b = bytes(5000, 7);
    const viaSubtle = await sha256Hex(b);
    expect(viaSubtle).toBe(await ref(b));
    vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) });
    expect((globalThis as { crypto: { subtle?: unknown } }).crypto.subtle).toBeUndefined();
    expect(await sha256Hex(b)).toBe(viaSubtle);
  });
});
