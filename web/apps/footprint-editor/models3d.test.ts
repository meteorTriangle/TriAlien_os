import { describe, expect, it, vi } from 'vitest';
import { GlbCache, MemoryCacheStorage, sha256Hex, writeGlb, type Converter } from '@webos/model3d';
import { parse, type SList } from '@webos/eda-core';
import { ModelLoader, gunzipIfNeeded, readAll, type ModelFs } from './models3d';
import { fmtOffset, fmtRotation, fmtScale, parseValue, rotationFromUi, rotationToUi, wrapRotation } from './fp-models-tab';

const fsOf = (files: Record<string, string>, limit = Infinity): ModelFs => ({
  read: vi.fn(async (p: string) => {
    const t = files[p];
    if (t === undefined) throw new Error(`stat "${p}": not found`);
    if (t.length > limit) throw new Error('file too large; use fs.downloadUrl');
    return new TextEncoder().encode(t).buffer as ArrayBuffer;
  }),
  write: vi.fn(async () => undefined),
  delete: vi.fn(async () => undefined),
  mkdir: vi.fn(async () => undefined),
  downloadUrl: vi.fn(async (p: string) => `/dl?${p}`),
});

describe('3D Models 分頁的數值格式（KiCad formatScaleValue／formatRotationValue／formatOffsetValue）', () => {
  it('formats like KiCad', () => {
    expect(fmtScale(1)).toBe('1.0000');
    expect(fmtScale(1.1)).toBe('1.1000');
    expect(fmtRotation(90)).toBe('90.00°');
    expect(fmtRotation(-0)).toBe('0.00°');
    expect(fmtOffset(0.254)).toBe('0.254000 mm');
  });

  it('parses numbers with optional units', () => {
    expect(parseValue('2', 'scale')).toBe(2);
    expect(parseValue(' 90° ', 'rotation')).toBe(90);
    expect(parseValue('0,5', 'offset')).toBe(0.5);
    expect(parseValue('10 mil', 'offset')).toBeCloseTo(0.254, 9);
    expect(parseValue('0.1in', 'offset')).toBeCloseTo(2.54, 9);
    expect(parseValue('abc', 'offset')).toBeNull();
  });

  it('keeps rotation within ±180°', () => {
    expect(wrapRotation(90)).toBe(90);
    expect(wrapRotation(180)).toBe(180);
    expect(wrapRotation(270)).toBe(-90);
    expect(wrapRotation(-190)).toBe(170);
  });
});

describe('Rotation 的正負號（rec-fp3d.sh m-spin）', () => {
  it('對話框顯示檔案值的相反數；改了之後三軸都取負號寫回', () => {
    expect(rotationToUi([0, 0, -90])).toEqual([0, 0, 90]);
    const ui = rotationToUi([0, 0, 0]);
    expect(ui.map(fmtRotation)).toEqual(['0.00°', '0.00°', '0.00°']);
    ui[0] = 90;
    const file = rotationFromUi(ui);
    expect(file[0]).toBe(-90);
    expect(Object.is(file[1], -0) && Object.is(file[2], -0)).toBe(true);
  });
});

describe('ModelLoader', () => {
  it('expands KIPRJMOD and legacy 3D model variables', () => {
    const l = new ModelLoader(fsOf({}), () => ({ KIPRJMOD: 'user:/proj' }));
    expect(l.resolve('${KIPRJMOD}/3d/a.step')).toBe('user:/proj/3d/a.step');
    expect(l.resolve('${KICAD6_3DMODEL_DIR}/R.3dshapes/R.wrl')).toBe('kicad:/3dmodels/R.3dshapes/R.wrl');
    expect(l.resolve('${UNKNOWN}/a.step')).toBeNull();
    expect(l.resolve('${KIPRJMOD}/a.igs')).toBeNull();
  });

  it('falls back to a download URL for files over the SDK read limit', async () => {
    const fs = fsOf({ 'user:/big.wrl': 'x'.repeat(100), 'user:/small.wrl': 'ok' }, 10);
    const fetchMock = vi.fn(async () => new Response('downloaded'));
    vi.stubGlobal('fetch', fetchMock);
    try {
      expect(new TextDecoder().decode(await readAll(fs, 'user:/small.wrl'))).toBe('ok');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(new TextDecoder().decode(await readAll(fs, 'user:/big.wrl'))).toBe('downloaded');
      expect(fs.downloadUrl).toHaveBeenCalledWith('user:/big.wrl');
      await expect(readAll(fs, 'user:/missing.wrl')).rejects.toThrow('not found');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('cache hit by size + mod_time: the source file is not read again', async () => {
    const files = new Map<string, Uint8Array>();
    const src = new TextEncoder().encode('#VRML V2.0 utf8\n');
    files.set('user:/p/a.wrl', src);
    const stat = { size: src.length, mod_time: '2026-12-07T10:00:00.123456789Z' };
    const fs: ModelFs = {
      read: vi.fn(async (p: string) => {
        const b = files.get(p);
        if (!b) throw new Error(`stat "${p}": not found`);
        return b.slice().buffer as ArrayBuffer;
      }),
      write: vi.fn(async (p: string, d: ArrayBuffer) => void files.set(p, new Uint8Array(d))),
      delete: vi.fn(async (p: string) => void files.delete(p)),
      mkdir: vi.fn(async () => undefined),
      stat: vi.fn(async () => stat),
    };
    // 快取裡已有這個來源的 GLB（上次轉的）
    const hash = await sha256Hex(src);
    const glb = writeGlb({ meshes: [], root: { name: 'r' } });
    const never: Converter = { convert: () => Promise.reject(new Error('should not convert')) };
    const key = await new GlbCache({ storage: new MemoryCacheStorage(), converter: never }).key(new Uint8Array(0), 'wrl', {}, hash);
    files.set(`user:/.webos-cache/models/${key}`, glb);
    const stampKey = `${(await sha256Hex(new TextEncoder().encode('user:/p/a.wrl'))).slice(0, 32)}.src.json`;
    const stampOf = (o: object) => new TextEncoder().encode(JSON.stringify({ path: 'user:/p/a.wrl', ...stat, hash, ...o }));
    files.set(`user:/.webos-cache/models/${stampKey}`, stampOf({}));
    const l = new ModelLoader(fs, () => ({ KIPRJMOD: 'user:/p' }));
    const r = await l.load('${KIPRJMOD}/a.wrl');
    expect(r.hit).toBe(true);
    expect(Array.from(r.glb)).toEqual(Array.from(glb));
    expect(vi.mocked(fs.read).mock.calls.map((c) => c[0])).not.toContain('user:/p/a.wrl');
    // 修改時間對不上（檔案改過）：讀來源檔重算雜湊；內容一樣時仍是快取命中，並更新記錄
    files.set(`user:/.webos-cache/models/${stampKey}`, stampOf({ mod_time: '2026-12-01T00:00:00Z' }));
    l.forget();
    const r2 = await l.load('${KIPRJMOD}/a.wrl');
    expect(r2.hit).toBe(true);
    expect(vi.mocked(fs.read).mock.calls.map((c) => c[0])).toContain('user:/p/a.wrl');
    await vi.waitFor(() => expect(JSON.parse(new TextDecoder().decode(files.get(`user:/.webos-cache/models/${stampKey}`)!)).mod_time).toBe(stat.mod_time));
    l.dispose();
  });

  it('says why a path cannot be resolved', async () => {
    const l = new ModelLoader(fsOf({}), () => ({ KIPRJMOD: 'user:/p' }));
    expect(l.unresolved('${LCSC}/EasyEDA.3dshapes/X.step.gz')).toMatch(/\$\{LCSC\} 沒有定義.*Configure Paths/);
    expect(l.unresolved('C:/Users/me/3d/a.step')).toMatch(/本機路徑/);
    expect(l.unresolved('/home/me/a.step')).toMatch(/本機路徑/);
    expect(l.unresolved('${KIPRJMOD}/a.igs')).toMatch(/不支援/);
    expect(l.unresolved('${KIPRJMOD}/a.step.gz')).toBeNull();
    expect(l.resolve('${KIPRJMOD}/a.wrz')).toBe('user:/p/a.wrz');
    await expect(l.load('${LCSC}/a.step')).rejects.toThrow(/LCSC/);
  });

  it('explains a missing official 3D library (deployed without WEBOS_KICAD_LIBS=all)', async () => {
    const fs: ModelFs = { ...fsOf({}), stat: vi.fn(async (p: string) => Promise.reject(new Error(`stat "${p}": not found`))) };
    const l = new ModelLoader(fs, () => ({}));
    await expect(l.load('${KICAD9_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603_1608Metric.step')).rejects.toThrow(/官方 3D 模型庫.*WEBOS_KICAD_LIBS=all/);
    // 模型庫有安裝、只是缺這個檔：照實說讀不到
    const fs2: ModelFs = { ...fsOf({}), stat: vi.fn(async () => ({ size: 0, mod_time: '' })) };
    await expect(new ModelLoader(fs2, () => ({})).load('${KICAD10_3DMODEL_DIR}/X.3dshapes/missing.step')).rejects.toThrow(/讀不到模型檔 kicad:\/3dmodels\/X.3dshapes\/missing.step/);
  });

  it('loads kicad-embed:// models from the footprint and gzip-compressed model files', async () => {
    const files = new Map<string, Uint8Array>();
    const vrml = new TextEncoder().encode('#VRML V2.0 utf8\n');
    const gz = new Uint8Array(await new Response(new Blob([vrml]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    expect(Array.from(await gunzipIfNeeded(gz))).toEqual(Array.from(vrml));
    expect(await gunzipIfNeeded(vrml)).toBe(vrml);
    files.set('user:/p/a.wrl.gz', gz);
    const fs: ModelFs = {
      read: vi.fn(async (p: string) => {
        const b = files.get(p);
        if (!b) throw new Error(`stat "${p}": not found`);
        return b.slice().buffer as ArrayBuffer;
      }),
      write: vi.fn(async (p: string, d: ArrayBuffer) => void files.set(p, new Uint8Array(d))),
      delete: vi.fn(async () => undefined),
      mkdir: vi.fn(async () => undefined),
    };
    // 解壓後的內容已經轉過（快取裡有 GLB）：不需要轉檔
    const glb = writeGlb({ meshes: [], root: { name: 'r' } });
    const never: Converter = { convert: () => Promise.reject(new Error('should not convert')) };
    const key = await new GlbCache({ storage: new MemoryCacheStorage(), converter: never }).key(new Uint8Array(0), 'wrl', {}, await sha256Hex(vrml));
    files.set(`user:/.webos-cache/models/${key}`, glb);
    const b64 = btoa(String.fromCharCode(...vrml));
    const fp = parse(`(footprint "X" (embedded_files (file (name "a.wrl") (type model) (data |${b64}|))))`) as SList;
    const l = new ModelLoader(fs, () => ({ KIPRJMOD: 'user:/p' }), undefined, () => [fp]);
    expect((await l.load('kicad-embed://a.wrl')).hit).toBe(true);
    expect((await l.load('${KIPRJMOD}/a.wrl.gz')).hit).toBe(true);
    await expect(l.load('kicad-embed://b.step')).rejects.toThrow(/內嵌檔案「b.step」不在/);
    l.dispose();
  });
});
