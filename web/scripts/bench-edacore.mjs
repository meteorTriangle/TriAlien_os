// eda-core 效能量測：node --import ./scripts/ts-loader.mjs scripts/bench-edacore.mjs [--big] [檔案...]
// 預設量測 .fixtures 裡的 3 個樣本（2.3 MB 符號庫、5.8 MB 電路板、小型原理圖）；--big 再加 70 MB／85 MB 電路板。
// 另外以 Worker thread 量測「在 Worker 中解析 5.8 MB 電路板」的實際牆鐘時間。
import { readFileSync, existsSync, statSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { parse } from '../packages/eda-core/sexpr/parse.ts';
import { serialize } from '../packages/eda-core/sexpr/serialize.ts';

const root = new URL('../.fixtures/kicad/', import.meta.url).pathname;
const args = process.argv.slice(2);
const big = args.includes('--big');
let files = args.filter((a) => !a.startsWith('--'));
if (files.length === 0) {
  files = [
    root + 'symbols/Device.kicad_sym',
    root + 'demos/video/video.kicad_sch',
    root + 'demos/video/video.kicad_pcb',
  ];
  if (big) files.push(root + 'demos/vme-wren/vme-wren.kicad_pcb', root + 'demos/jetson-agx-thor-baseboard/jetson-agx-thor-baseboard.kicad_pcb');
}
files = files.filter((f) => existsSync(f));
if (files.length === 0) {
  console.log('找不到 fixtures（執行 scripts/fetch-kicad-fixtures.sh）');
  process.exit(0);
}
const mb = (n) => (n / 1048576).toFixed(0) + ' MB';

for (const f of files) {
  const size = statSync(f).size;
  const t0 = performance.now();
  const text = readFileSync(f, 'utf8');
  const tRead = performance.now() - t0;
  global.gc?.();
  const m0 = process.memoryUsage().heapUsed;
  const t1 = performance.now();
  const tree = parse(text);
  const tParse = performance.now() - t1;
  global.gc?.();
  const m1 = process.memoryUsage().heapUsed;
  const t2 = performance.now();
  const out = serialize(tree);
  const tSer = performance.now() - t2;
  console.log(
    `${f.replace(root, '')}  ${mb(size)}  read ${tRead.toFixed(0)} ms  parse ${tParse.toFixed(0)} ms (${(size / 1048576 / (tParse / 1000)).toFixed(0)} MB/s)  serialize ${tSer.toFixed(0)} ms  tree ≈ ${mb(m1 - m0)}  identical=${out === text}  rss ${mb(process.memoryUsage().rss)}`,
  );
}

// Worker thread：整個流程（含把檔案內容傳進去、把壓縮後的樹傳回來）
const pcb = files.find((f) => f.endsWith('video.kicad_pcb'));
if (pcb) {
  const code = `
    const { parentPort, workerData } = require('node:worker_threads');
    import(workerData.loader).then(() => import(workerData.mod)).then(async (m) => {
      const t = performance.now();
      const tree = m.parse(workerData.text);
      parentPort.postMessage({ ms: performance.now() - t, n: tree.items.length });
    });`;
  const text = readFileSync(pcb, 'utf8');
  const t = performance.now();
  const w = new Worker(code, { eval: true, workerData: { text, mod: new URL('../packages/eda-core/sexpr/parse.ts', import.meta.url).href, loader: new URL('./ts-loader.mjs', import.meta.url).href } });
  await new Promise((res, rej) => {
    w.on('message', (m) => {
      console.log(`worker thread: video.kicad_pcb parse ${m.ms.toFixed(0)} ms in worker (wall incl. startup ${(performance.now() - t).toFixed(0)} ms)`);
      res();
    });
    w.on('error', rej);
  });
  await w.terminate();
}
