// 純 TypeScript ZIP 封存與解封存（供 KiCad 專案封存／解封存與自動備份使用，不引入外部套件）。
// 寫出支援 Store（0）或 Deflate（8，瀏覽器有 CompressionStream 時）；讀取支援 Store（0）與 Deflate（8）。

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 驗證 ZIP 內部路徑，防止路徑穿越攻擊。 */
export function sanitizeZipPath(raw: string): string {
  const norm = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = norm.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.length === 0 || parts.some((p) => p === '..')) throw new Error(`unsafe zip entry path: ${raw}`);
  return parts.join('/');
}

/**
 * 資料送進壓縮／解壓串流。讀寫要同時進行：先等寫入完成再讀，超過串流緩衝的資料會永遠卡住。
 */
async function pipe(stream: { readable: ReadableStream; writable: WritableStream }, data: Uint8Array): Promise<Uint8Array> {
  const w = stream.writable.getWriter();
  const [buf] = await Promise.all([new Response(stream.readable).arrayBuffer(), w.write(data as unknown as BufferSource).then(() => w.close())]);
  return new Uint8Array(buf);
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    return await pipe(new CompressionStream('deflate-raw'), data);
  } catch {
    return null;
  }
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('deflate decompression is not supported in this environment');
  return pipe(new DecompressionStream('deflate-raw'), data);
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export async function createZip(entries: readonly ZipEntry[]): Promise<Uint8Array> {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const name = sanitizeZipPath(e.name);
    const nameBytes = enc.encode(name);
    const crc = crc32(e.data);
    const compressed = e.data.length > 32 ? await deflateRaw(e.data) : null;
    const useDeflate = compressed !== null && compressed.length < e.data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed! : e.data;

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, method, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, e.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    locals.push(lh, payload);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centrals.push(ch);

    offset += lh.length + payload.length;
  }

  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const out = new Uint8Array(offset + cdSize + 22);
  let pos = 0;
  for (const b of locals) {
    out.set(b, pos);
    pos += b.length;
  }
  for (const c of centrals) {
    out.set(c, pos);
    pos += c.length;
  }
  out.set(eocd, pos);
  return out;
}

export async function extractZip(zip: Uint8Array): Promise<ZipEntry[]> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocdPos = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('invalid zip: missing EOCD');
  const count = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  const out: ZipEntry[] = [];
  let pos = cdOffset;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > zip.length || view.getUint32(pos, true) !== 0x02014b50) throw new Error('invalid zip: bad central directory');
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const rawName = dec.decode(zip.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    if (rawName.endsWith('/')) continue; // 目錄項目
    const name = sanitizeZipPath(rawName);
    if (localOffset + 30 > zip.length || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error('invalid zip: bad local header');
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const rawData = zip.subarray(dataStart, dataStart + compSize);
    let data: Uint8Array;
    if (method === 0) data = new Uint8Array(rawData);
    else if (method === 8) data = await inflateRaw(rawData);
    else throw new Error(`unsupported zip compression method: ${method}`);
    if (data.length !== uncompSize || crc32(data) !== crc) throw new Error(`corrupt zip entry: ${name}`);
    out.push({ name, data });
  }
  return out;
}
