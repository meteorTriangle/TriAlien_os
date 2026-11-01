// 瀏覽器驗證（需要另外安裝 playwright 與 chromium；不是專案依賴）：
//   1) cd web && npx vite build --config packages/model3d/demo/vite.config.ts --outDir <dir>
//   2) 以 Gateway 的 CSP 標頭提供 <dir>（見 README「在嚴格 CSP 下驗證」）
//   3) 在裝有 playwright 的目錄：node e2e.mjs http://127.0.0.1:4173/
// 檢查：軌道／縮放／平移、拾取、剖面、量測（含滑鼠）、模型變換、材質覆寫、GLB 重新解析、資源洩漏、dispose、CSP 違規。
import { chromium } from 'playwright';
const base = process.argv[2] ?? 'http://127.0.0.1:4173/';

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`console.${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
await page.addInitScript(() => {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
});
await page.goto(base);
await page.waitForFunction(() => window.__model3d);
const ok = (name, cond, extra = '') => { console.log(cond ? 'PASS' : 'FAIL', name, extra); if (!cond) process.exitCode = 1; };

await page.selectOption('select >> nth=0', 'box');
await page.waitForFunction(() => window.__model3d.viewer.model !== null, null, { timeout: 60000 });

// ---- 軌道旋轉 ----
const cam0 = await page.evaluate(() => window.__model3d.viewer.camera.position.toArray());
const box = await page.locator('#view canvas').boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2 + 60, { steps: 8 });
await page.mouse.up();
const cam1 = await page.evaluate(() => (window.__model3d.viewer.renderNow(), window.__model3d.viewer.camera.position.toArray()));
const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const tgt = await page.evaluate(() => window.__model3d.viewer.controls.target.toArray());
ok('orbit moves camera', dist(cam0, cam1) > 1, `moved ${dist(cam0, cam1).toFixed(2)}mm`);
ok('orbit keeps distance to target', Math.abs(dist(cam0, tgt) - dist(cam1, tgt)) < 0.01);
// 滾輪縮放
await page.mouse.wheel(0, -400);
await page.evaluate(() => window.__model3d.viewer.renderNow());
const cam2 = await page.evaluate(() => window.__model3d.viewer.camera.position.toArray());
ok('wheel zooms', dist(cam2, tgt) < dist(cam1, tgt) - 0.1, `${dist(cam1, tgt).toFixed(2)} -> ${dist(cam2, tgt).toFixed(2)}`);
// 右鍵平移
await page.mouse.move(box.x + 300, box.y + 300);
await page.mouse.down({ button: 'right' });
await page.mouse.move(box.x + 380, box.y + 330, { steps: 5 });
await page.mouse.up({ button: 'right' });
const tgt2 = await page.evaluate(() => window.__model3d.viewer.controls.target.toArray());
ok('right-drag pans target', dist(tgt, tgt2) > 0.05, `${dist(tgt, tgt2).toFixed(3)}mm`);

// ---- 疊加 / pick / 剖面 ----
await page.evaluate(() => window.__model3d.viewer.setView('top'));
await page.evaluate(() => window.__model3d.viewer.renderNow());
const pickInfo = await page.evaluate(() => {
  const v = window.__model3d.viewer;
  const r = v.canvas.getBoundingClientRect();
  const p = v.pick(r.width / 2, r.height / 2);
  return p && { z: p.point[2], mesh: p.meshName, mat: p.materialName, overlay: p.overlay };
});
ok('pick center hits the top of the model', pickInfo && pickInfo.z > 0.9, JSON.stringify(pickInfo));

await page.evaluate(() => window.__model3d.viewer.setClipping({ axis: 'z', offset: 0.6 }));
const pickClipped = await page.evaluate(() => {
  const v = window.__model3d.viewer;
  v.renderNow();
  const r = v.canvas.getBoundingClientRect();
  const p = v.pick(r.width / 2, r.height / 2);
  return p && p.point[2];
});
ok('clipped region is not pickable (hit below plane)', pickClipped !== null && pickClipped <= 0.6 + 1e-6, `z=${pickClipped}`);
await page.evaluate(() => window.__model3d.viewer.setView('iso'));
await page.evaluate(() => window.__model3d.viewer.renderNow());
// 像素比較：有／無剖面時畫面不同
const png = async () => (await page.locator('#view').screenshot()).toString('base64');
const withClip = await png();
await page.evaluate(() => window.__model3d.viewer.setClipping(null));
await page.evaluate(() => window.__model3d.viewer.renderNow());
const noClip = await png();
ok('clipping changes the rendered image', withClip !== noClip);
// 翻轉
await page.evaluate(() => window.__model3d.viewer.setClipping({ axis: 'x', offset: 0, flip: true }));
const clipState = await page.evaluate(() => window.__model3d.viewer.getClipping());
ok('getClipping', clipState.axis === 'x' && clipState.flip === true);
await page.evaluate(() => window.__model3d.viewer.setClipping(null));

// ---- 量測：已知幾何（box.step: 本體 4×2×1，位於原點）----
await page.selectOption('select >> nth=0', 'box');
await page.waitForFunction(() => window.__model3d.viewer.model?.meshes === 2, null, { timeout: 30000 });
await page.evaluate(() => { const v = window.__model3d.viewer; v.setView('iso'); v.renderNow(); });
const m = await page.evaluate(() => {
  const v = window.__model3d.viewer;
  v.setMeasureMode(true);
  v.renderNow();
  const a = v.projectToScreen([0, 0, 1]);
  const b = v.projectToScreen([4, 0, 1]);
  // 稍微偏離頂點，應吸附到頂點
  const r1 = v.measureClick(a.x + 3, a.y + 2);
  const r2 = v.measureClick(b.x - 2, b.y + 3);
  return { r1, r2, res: v.getMeasurement() };
});
ok('measure snaps to vertices', m.r1?.snap === 'vertex' && m.r2?.snap === 'vertex', JSON.stringify([m.r1, m.r2]));
ok('measure distance 4.000 mm', m.res && Math.abs(m.res.distance - 4) < 1e-4, `d=${m.res?.distance}`);
// 真實滑鼠點擊
const m2 = await page.evaluate(() => {
  const v = window.__model3d.viewer;
  v.clearMeasurement();
  v.renderNow();
  const r = v.canvas.getBoundingClientRect();
  const a = v.projectToScreen([1, 1, 1]);
  const b = v.projectToScreen([3, 1, 1]);
  return { a: { x: r.left + a.x, y: r.top + a.y }, b: { x: r.left + b.x, y: r.top + b.y } };
});
await page.mouse.click(m2.a.x, m2.a.y);
await page.mouse.click(m2.b.x, m2.b.y);
const res2 = await page.evaluate(() => window.__model3d.viewer.getMeasurement());
ok('real mouse clicks measure 2.000 mm', res2 && Math.abs(res2.distance - 2) < 1e-4, `d=${res2?.distance}`);
const labelText = await page.evaluate(() => document.querySelector('.webos-m3d-label')?.textContent);
ok('label shows distance', /2\.000 mm/.test(labelText ?? ''), labelText);
await page.evaluate(() => window.__model3d.viewer.renderNow());
// 拖曳（旋轉）不會被當成量測點擊
await page.evaluate(() => window.__model3d.viewer.clearMeasurement());
await page.mouse.move(box.x + 500, box.y + 400);
await page.mouse.down();
await page.mouse.move(box.x + 560, box.y + 430, { steps: 4 });
await page.mouse.up();
ok('drag is not a measure click', (await page.evaluate(() => window.__model3d.viewer.getMeasurement())) === null);
await page.evaluate(() => window.__model3d.viewer.setMeasureMode(false));

// ---- 模型變換（KiCad 語意）----
const tb = await page.evaluate(() => {
  const v = window.__model3d.viewer;
  const b0 = v.getBounds();
  v.setTransform({ offset: [10, 20, 30], rotation: [0, 0, 90], scale: [1, 1, 1] });
  const b1 = v.getBounds();
  v.setTransform({});
  return { b0, b1 };
});
// 本體 4×2×1 + 針腳；rotate z=90 → 取負號 -90°：x→-y。範圍 x:[0,5]→y:[-5,0]
ok('transform: rotate z=90 maps x∈[0,5] to y∈[-5,0] then offsets', Math.abs(tb.b1.min[1] - (20 - 5)) < 1e-4 && Math.abs(tb.b1.max[1] - 20) < 1e-4 && Math.abs(tb.b1.min[2] - 30) < 1e-4, JSON.stringify(tb.b1));

// ---- 材質覆寫 ----
const ov = await page.evaluate(() => {
  const v = window.__model3d.viewer;
  v.overrideMaterials([{ color: '#2f6b3a' }]);
  v.renderNow();
  const colors = [];
  v.scene.traverse((o) => { if (o.isMesh && o.parent?.parent !== null && o.userData.__origMaterial) colors.push(o.material.color.getHexString()); });
  v.overrideMaterials(null);
  const restored = [];
  v.scene.traverse((o) => { if (o.isMesh && o.userData.__origMaterial) restored.push(o.material === o.userData.__origMaterial); });
  return { colors, restored, made: v.info.geometries };
});
ok('override recolors all model meshes', ov.colors.length > 0 && ov.colors.every((c) => c === '2f6b3a'), ov.colors.join());
ok('override(null) restores originals', ov.restored.every(Boolean));

// ---- 主題 ----
await page.evaluate(() => window.__model3d.viewer.setTheme('dark'));
await page.evaluate(() => window.__model3d.viewer.renderNow());
await page.evaluate(() => window.__model3d.viewer.setTheme('light'));

// ---- 線框 ----
await page.evaluate(() => { window.__model3d.viewer.setWireframe(true); window.__model3d.viewer.renderNow(); });
await page.evaluate(() => window.__model3d.viewer.setWireframe(false));

// ---- GLB 以 GLTFLoader 重新解析（匯出的快取內容）----
const reparse = await page.evaluate(async () => {
  const { storage, viewer } = window.__model3d;
  const key = storage.keys()[0];
  const glb = await storage.get(key);
  const info = await viewer.loadGlb(glb);
  return { keys: storage.keys().length, meshes: info.meshes, extras: info.extras };
});
ok('cached GLB re-parses with GLTFLoader', reparse.meshes > 0 && reparse.extras?.units === 'mm', JSON.stringify(reparse));

// ---- 洩漏檢查 ----
const leak2 = await page.evaluate(async () => {
  const { viewer, storage } = window.__model3d;
  const glbs = await Promise.all(storage.keys().map((k) => storage.get(k)));
  const v = viewer;
  v.clearModel();
  v.renderNow();
  const base = v.info;
  const rows = [];
  for (let i = 0; i < 30; i++) {
    await v.loadGlb(glbs[i % glbs.length]);
    v.setClipping({ axis: 'z', offset: 0.5 });
    v.overrideMaterials([{ color: 0xff0000 }]);
    v.renderNow();
    if (i % 10 === 9) rows.push({ i: i + 1, ...v.info });
    v.overrideMaterials(null);
    v.setClipping(null);
    v.clearModel();
  }
  v.renderNow();
  return { base, rows, after: v.info };
});
console.log('baseline', JSON.stringify(leak2.base), '\nafter 30 load/clear cycles', JSON.stringify(leak2.after));
ok('no geometry leak after 30 cycles', leak2.after.geometries === leak2.base.geometries && leak2.after.textures === leak2.base.textures, '');
ok('programs bounded', leak2.after.programs <= 6, String(leak2.after.programs));

// ---- dispose ----
const disp = await page.evaluate(async () => {
  const { viewer, storage } = window.__model3d;
  const glb = await storage.get(storage.keys()[0]);
  await viewer.loadGlb(glb);
  viewer.setMeasureMode(true);
  viewer.measureClick(100, 100);
  viewer.renderNow();
  const container = viewer.canvas.parentElement;
  const gl = viewer.renderer.getContext();
  const frameBefore = viewer.renderer.info.render.frame;
  viewer.dispose();
  await new Promise((r) => setTimeout(r, 200));
  return {
    children: container.childElementCount,
    geometries: viewer.renderer.info.memory.geometries,
    textures: viewer.renderer.info.memory.textures,
    lost: gl.isContextLost(),
    framesAfter: viewer.renderer.info.render.frame - frameBefore,
    disposed: viewer.isDisposed,
    twice: (viewer.dispose(), true),
  };
});
console.log('after dispose', JSON.stringify(disp));
ok('dispose frees everything', disp.children === 0 && disp.geometries === 0 && disp.textures === 0 && disp.lost && disp.framesAfter === 0 && disp.disposed);

console.log('CSP violations:', await page.evaluate(() => window.__csp));
console.log('console problems:', problems);
if ((await page.evaluate(() => window.__csp)).length || problems.length) process.exitCode = 1;
await browser.close();
