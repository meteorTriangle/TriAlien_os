// node:worker_threads 效能：node --experimental-transform-types --import ./register.mjs perf-worker.mjs <.kicad_pcb>
import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import { decodeTree } from '../sexpr/codec.ts';
import { parse } from '../sexpr/parse.ts';
import { serialize } from '../sexpr/serialize.ts';

const file = process.argv[2];
const text = fs.readFileSync(file, 'utf8');
const bytes = fs.readFileSync(file);
console.log(`${file}: ${(bytes.length / 1e6).toFixed(2)} MB`);

// 主執行緒基準（SKIP_MAIN=1 可略過以節省記憶體）
if (!process.env.SKIP_MAIN) {
  let t0 = performance.now();
  const root = parse(text);
  const mainParse = performance.now() - t0;
  t0 = performance.now();
  const out = serialize(root);
  console.log(`main thread: parse ${mainParse.toFixed(0)} ms, serialize ${(performance.now() - t0).toFixed(0)} ms, identical=${out === text}`);
}

const execArgv = ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', '--import', new URL('./register.mjs', import.meta.url).href];
const w = new Worker(new URL('./node-worker.mjs', import.meta.url), { execArgv });
let id = 0;
const pending = new Map();
w.on('message', (m) => { const p = pending.get(m.id); if (p && (m.type === 'result' || m.type === 'error')) { pending.delete(m.id); m.type === 'error' ? p.rej(new Error(m.message)) : p.res(m.value); } });
w.on('error', (e) => { console.error('worker error', e); process.exit(1); });
const call = (task, payload, transfer = []) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); w.postMessage({ type: 'run', id: i, task, payload }, transfer); });
// 暖機（載入模組）
await call('eda.roundtrip', { text: '(a)' });
for (let round = 0; round < 3; round++) {
  const buf = new Uint8Array(bytes); // 複製一份用來轉移
  const t1 = performance.now();
  const r = await call('eda.parse', { bytes: buf }, [buf.buffer]);
  const tWorker = performance.now() - t1; // 往返：傳入位元組 → Worker 解碼＋解析＋編碼 → 轉移回來
  const t2 = performance.now();
  const doc = decodeTree(r.tree);
  const tDecode = performance.now() - t2;
  console.log(`worker round ${round}: end-to-end(parse in worker + transfer) ${tWorker.toFixed(0)} ms (worker-internal ${r.ms.toFixed(0)} ms), main-thread decode ${tDecode.toFixed(0)} ms, root=${doc.head}`);
}
const t3 = performance.now();
const rt = await call('eda.roundtrip', { bytes: new Uint8Array(bytes) });
console.log(`worker roundtrip task: parse ${rt.parseMs.toFixed(0)} ms, serialize ${rt.serializeMs.toFixed(0)} ms, identical=${rt.identical}, total ${(performance.now() - t3).toFixed(0)} ms`);
const t4 = performance.now();
const b = await call('eda.board', { bytes: new Uint8Array(bytes) });
console.log(`worker board task (parse+extract+PCB connectivity): ${(performance.now() - t4).toFixed(0)} ms, counts=${JSON.stringify(b.counts)}, unconnected=${b.connectivity.unconnected}`);
await w.terminate();
