// model3d 示範頁：選檔或拖放 STEP／WRL／GLB → Worker 轉成 GLB（含快取）→ three.js 檢視。
// 其他工程師可以把這個頁面當成 App 的起點（見 ../README.md）。
import './style.css';
// 以 ?raw 打包進程式（避免小檔被內嵌成 data: URL；Gateway 的 connect-src 不允許 fetch data:）。
import boxStep from '../fixtures/box.step?raw';
import tinyWrl from '../fixtures/tiny.wrl?raw';
import { GlbCache, MemoryCacheStorage } from '../cache';
import { ModelConverter } from '../converter';
import type { SourceKind } from '../convert-core';
import { syntheticStep } from '../stepgen';
import { Viewer3D } from '../viewer';

const $ = <T extends HTMLElement>(tag: string, props: Partial<T> & { className?: string } = {}, ...kids: Array<Node | string>): T => {
  const el = Object.assign(document.createElement(tag), props) as T;
  el.append(...kids);
  return el;
};

const app = document.getElementById('app')!;
const bar = $('div', { className: 'bar' });
const view = $('div', { id: 'view' });
const status = $('div', { className: 'status' });
app.append(bar, view, status);

const converter = new ModelConverter({ poolSize: 1 });
const storage = new MemoryCacheStorage(512 * 1024 * 1024);
const cache = new GlbCache({ storage, converter, onError: (e) => console.warn('cache', e) });
const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
let theme: 'light' | 'dark' = new URLSearchParams(location.search).get('theme') === 'dark' || prefersDark ? 'dark' : 'light';
document.documentElement.dataset.theme = theme;
const viewer = new Viewer3D(view, { theme });

let abort: AbortController | null = null;
const msg = $('span');
const progress = $<HTMLProgressElement>('progress', { max: 1, value: 0, hidden: true });
const cancelBtn = $<HTMLButtonElement>('button', { textContent: '取消轉換', hidden: true });
const counters = $('span');
status.append(progress, cancelBtn, msg, counters);

const button = (label: string, onClick: () => void, toggle = false) => {
  const b = $<HTMLButtonElement>('button', { textContent: label, type: 'button' });
  b.addEventListener('click', () => {
    onClick();
    if (toggle) b.classList.toggle('on');
  });
  return b;
};
const num = (v: number, step = 1) => $<HTMLInputElement>('input', { type: 'number', value: String(v), step: String(step) });
const group = (label: string, ...kids: Array<Node | string>) => $('fieldset', {}, $('legend', { textContent: label }), ...kids);

function kindOf(name: string): SourceKind | 'glb' | null {
  const n = name.toLowerCase();
  if (n.endsWith('.step') || n.endsWith('.stp')) return 'step';
  if (n.endsWith('.wrl')) return 'wrl';
  if (n.endsWith('.glb')) return 'glb';
  return null;
}

async function load(name: string, bytes: Uint8Array) {
  const kind = kindOf(name);
  if (!kind) return void (msg.textContent = `不支援的檔案：${name}`);
  abort?.abort();
  const ac = (abort = new AbortController());
  const t0 = performance.now();
  try {
    let glb: Uint8Array;
    let how: string;
    if (kind === 'glb') {
      glb = bytes;
      how = 'GLB 直接載入';
    } else {
      progress.hidden = cancelBtn.hidden = false;
      progress.value = 0;
      const r = await cache.getOrConvert(bytes, kind, {
        signal: ac.signal,
        onProgress: (p) => {
          progress.value = p.fraction;
          msg.textContent = `轉換中：${p.stage}`;
        },
      });
      glb = r.glb;
      how = r.hit ? `快取命中（${r.totalMs.toFixed(0)} ms，含雜湊 ${r.hashMs.toFixed(0)} ms）` : `轉換 ${r.converted!.timings.totalMs.toFixed(0)} ms（讀取 ${r.converted!.timings.parseMs.toFixed(0)}、整理 ${r.converted!.timings.buildMs.toFixed(0)}、輸出 ${r.converted!.timings.encodeMs.toFixed(0)}）`;
    }
    const info = await viewer.loadGlb(glb);
    const size = info.bounds ? info.bounds.max.map((v, i) => (v - info.bounds!.min[i]!).toFixed(2)).join(' × ') : '?';
    msg.textContent = `${name}：${how}；${info.meshes} meshes / ${info.triangles} 三角形；${size} mm；GLB ${(glb.length / 1024).toFixed(1)} KiB；總計 ${(performance.now() - t0).toFixed(0)} ms`;
  } catch (e) {
    msg.textContent = (e as Error).name === 'AbortError' ? '已取消' : `失敗：${(e as Error).message}`;
  } finally {
    progress.hidden = cancelBtn.hidden = true;
    if (abort === ac) abort = null;
  }
}

const file = $<HTMLInputElement>('input', { type: 'file', accept: '.step,.stp,.wrl,.glb' });
file.addEventListener('change', async () => {
  const f = file.files?.[0];
  if (f) await load(f.name, new Uint8Array(await f.arrayBuffer()));
});
cancelBtn.addEventListener('click', () => abort?.abort());

const sample = $<HTMLSelectElement>('select');
for (const [v, t] of [['', '範例…'], ['box', 'box.step'], ['wrl', 'tiny.wrl'], ['synth', '合成 STEP（60 個多邊形柱，約 1.2 MB）']]) sample.append($<HTMLOptionElement>('option', { value: v, textContent: t }));
sample.addEventListener('change', async () => {
  const v = sample.value;
  sample.value = '';
  if (v === 'box') await load('box.step', new TextEncoder().encode(boxStep));
  else if (v === 'wrl') await load('tiny.wrl', new TextEncoder().encode(tinyWrl));
  else if (v === 'synth') await load('synthetic.step', new TextEncoder().encode(syntheticStep(60, 16)));
});

const views = $<HTMLSelectElement>('select');
for (const v of ['iso', 'top', 'bottom', 'front', 'back', 'left', 'right']) views.append($<HTMLOptionElement>('option', { value: v, textContent: v }));
views.addEventListener('change', () => viewer.setView(views.value as Parameters<Viewer3D['setView']>[0]));

const clipOn = $<HTMLInputElement>('input', { type: 'checkbox' });
const clipAxis = $<HTMLSelectElement>('select');
for (const a of ['x', 'y', 'z']) clipAxis.append($<HTMLOptionElement>('option', { value: a, textContent: a }));
clipAxis.value = 'z';
const clipFlip = $<HTMLInputElement>('input', { type: 'checkbox' });
const clipOffset = $<HTMLInputElement>('input', { type: 'range', min: '-50', max: '50', step: '0.05', value: '0.5' });
const clipText = $('span');
const applyClip = () => {
  clipText.textContent = `${Number(clipOffset.value).toFixed(2)} mm`;
  viewer.setClipping(clipOn.checked ? { axis: clipAxis.value as 'x' | 'y' | 'z', offset: Number(clipOffset.value), flip: clipFlip.checked } : null);
};
for (const el of [clipOn, clipAxis, clipFlip, clipOffset]) el.addEventListener('input', applyClip);

const tf = { off: [num(0, 0.1), num(0, 0.1), num(0, 0.1)], rot: [num(0, 5), num(0, 5), num(0, 5)], scale: [num(1, 0.1), num(1, 0.1), num(1, 0.1)] };
const applyTf = () => {
  const v = (a: HTMLInputElement[]) => a.map((i) => Number(i.value)) as [number, number, number];
  viewer.setTransform({ offset: v(tf.off), rotation: v(tf.rot), scale: v(tf.scale) });
};
for (const i of [...tf.off, ...tf.rot, ...tf.scale]) i.addEventListener('input', applyTf);

const bg = $<HTMLInputElement>('input', { type: 'color', value: '#2f6b3a' });
let boardColor = false;
let wire = false;
let axes = true;
let grid = true;

bar.append(
  file,
  sample,
  button('適配', () => viewer.fitToBounds()),
  views,
  button('深／淺色', () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    viewer.setTheme(theme);
  }),
  button('線框', () => viewer.setWireframe((wire = !wire)), true),
  button('座標軸', () => viewer.setAxesVisible((axes = !axes)), true),
  button('格線', () => viewer.setGridVisible((grid = !grid)), true),
  group('剖面', clipOn, clipAxis, $('label', {}, clipFlip, '反向'), clipOffset, clipText),
  button('量測', () => viewer.setMeasureMode(!viewer.measureMode), true),
  group('偏移 mm', ...tf.off),
  group('旋轉 °', ...tf.rot),
  group('縮放', ...tf.scale),
  group('材質覆寫', bg, button('套用到全部', () => {
    boardColor = !boardColor;
    viewer.overrideMaterials(boardColor ? [{ color: bg.value }] : null);
  })),
);
viewer.on('measure', (m) => {
  if (m) msg.textContent = `距離 ${m.distance.toFixed(3)} mm（Δ ${m.delta.map((d) => d.toFixed(3)).join(', ')}）`;
});

const tick = () => {
  const i = viewer.info;
  counters.textContent = `geometries ${i.geometries} · textures ${i.textures} · programs ${i.programs} · calls ${i.calls} · tris ${i.triangles}`;
};
setInterval(tick, 500);

for (const type of ['dragenter', 'dragover']) addEventListener(type, (e) => (e.preventDefault(), document.body.classList.add('drop')));
for (const type of ['dragleave', 'drop']) addEventListener(type, () => document.body.classList.remove('drop'));
addEventListener('drop', async (e) => {
  e.preventDefault();
  const f = (e as DragEvent).dataTransfer?.files[0];
  if (f) await load(f.name, new Uint8Array(await f.arrayBuffer()));
});

// 給自動化測試與其他工程師除錯用。
Object.assign(window, { __model3d: { viewer, converter, cache, storage, load } });
addEventListener('pagehide', () => (viewer.dispose(), converter.dispose()));
