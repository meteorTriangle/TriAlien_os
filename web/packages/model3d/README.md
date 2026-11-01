# @webos/model3d

通用 3D 工具包（Phase 14 的 3D 模型管理／預覽；Phase 18 的 3D 板預覽也會用）。不依賴 `@webos/eda-core`。

| 功能 | 模組 |
|---|---|
| STEP/STP → GLB（OpenCascade WASM，Web Worker，可取消，有進度） | `converter.ts`、`convert.worker.ts`、`step.ts` |
| WRL（VRML 2.0／KiCad）→ GLB（不可信輸入防護） | `wrl.ts` |
| 自寫 GLB 寫入器＋結構驗證器 | `glb.ts` |
| GLB 快取（內容雜湊鍵、儲存層抽象、VFS 轉接） | `cache.ts`、`vfs-storage.ts` |
| three.js 檢視器 `Viewer3D` | `viewer.ts` |
| 純數學（KiCad 模型變換、剖面、量測、吸附） | `math.ts` |
| Vite 外掛（CSP 下無 eval、Worker 建置、授權檔） | `vite-plugin.ts` |
| 示範頁 | `demo/` |

匯入：`import { … } from '@webos/model3d'`。主套件會連 three.js 一起打包；只要轉檔／快取（不顯示）的程式碼，請改用 `@webos/model3d/converter`、`@webos/model3d/cache`（子路徑 alias），或用 `await import('@webos/model3d/viewer')` 延後載入檢視器。

## 必須由主工程師加進 `web/vite.config.ts`

```ts
import { model3d } from './packages/model3d/vite-plugin';

export default defineConfig({
  plugins: [clipperNoEval(), model3d()],   // ← 加上 model3d()
  // 其他不用改。model3d() 會自己設定 worker.format = 'es' 與 worker.plugins。
});
```

並把使用到的 App 頁面加進 `APP_PAGES`（例如日後的 `model3d`／`footprint`）。`model3d()` 做了三件事：

1. 把 `occt-import-js` 的 Emscripten glue 中兩處 `Function(...)`（embind 動態產生呼叫包裝）換成等價的閉包版本——Gateway 的 `script-src` 沒有 `'unsafe-eval'`。上游升級導致找不到預期程式片段時**建置直接失敗**（`patchOcctGlue`），輸出若仍含 eval 呼叫也會失敗（`renderChunk`）。
2. 設定 Worker 建置：`worker.format = 'es'`（`convert.worker.ts` 內有懶載入 occt 的動態 import）並讓 Worker 建置也套用外掛（Vite 不會自動沿用主要外掛）。已驗證既有的 `gl-demo` Worker 在 ES 格式下仍能建置。
3. 輸出含 occt `.wasm` 時，在 `dist/vendor/licenses/` 附上 LGPL-2.1（occt-import-js、OpenCascade）與 three.js MIT 授權全文。

建置輸出：`assets/occt-import-js-<hash>.wasm`（7.6 MB，同源提供，不從 node_modules 讀）、`assets/convert.worker-<hash>.js`、`assets/occt-import-js-<hash>.js`（glue，只在第一次轉 STEP 時才被 Worker 動態載入）。
開發伺服器（`vite dev`）沒有 CSP，glue 不會被修補，這是預期的。

CSP 相容性：`style-src 'self'`（不需要 `unsafe-inline`，檢視器只用 CSSOM 屬性賦值）、`connect-src 'self'`（只 fetch 同源的 .wasm；GLB 以 ArrayBuffer 傳入，不用 blob:/data: 的 fetch）、`worker-src` 未設定時回退到 `script-src 'self'`（Worker 檔同源）。**不要**用 `new Worker(blobUrl)`。

## 快速開始

```ts
import { GlbCache, ModelConverter, Viewer3D, createVfsCacheStorage } from '@webos/model3d';

const converter = new ModelConverter();                       // Worker 在第一次轉檔時才建立
const cache = new GlbCache({
  converter,
  storage: createVfsCacheStorage(webos.fs, '/<磁碟>/.webos-cache/models'),
  onError: (e) => console.warn('cache', e),
});
const viewer = new Viewer3D(document.getElementById('view')!, { theme: 'dark' });

const ac = new AbortController();                             // 取消按鈕 → ac.abort()
const bytes = new Uint8Array(await webos.fs.read(path));
const r = await cache.getOrConvert(bytes, 'step', { signal: ac.signal, onProgress: (p) => bar.value = p.fraction });
await viewer.loadGlb(r.glb);                                  // r.hit === true：快取命中，沒有轉換
// 離開時：
viewer.dispose(); converter.dispose();
```

完整的 UI 例子見 `demo/main.ts`（選檔／拖放、進度與取消、剖面、量測、變換、材質覆寫、主題）。

## API

### 轉換與快取

- `new ModelConverter({ poolSize = 1, factory?, cancelTimeoutMs = 250 })`
  - `convert(bytes, 'step' | 'wrl', { quality?, unitScale?, merge?, signal?, onProgress?, transferSource? }) → ConvertResult`
  - `ConvertResult = { glb, kind, stats: {meshes,vertices,triangles,nodes,materials}, timings: {loadMs,parseMs,buildMs,encodeMs,totalMs}, warnings }`
  - 取消：`signal.abort()` 立即讓 Promise 以 `AbortError` 結束；STEP 讀取是不可中斷的同步呼叫，Worker 在 `cancelTimeoutMs` 內沒回應就被終止並汰換（WASM 記憶體隨之釋放，不洩漏）。
  - 預設把來源位元組複製一份給 Worker；`transferSource: true` 改為轉移（零複製，但呼叫端的 buffer 會被分離）。
  - `dispose()` 終止全部 Worker。
- `convertToGlb(bytes, kind, opts, { stepLoader, signal, progress })`：與 Worker 無關的核心（Node 測試與自訂打包用）。
- `new GlbCache({ storage, converter, onError? })`
  - `getOrConvert(source, kind, { …convert 選項, sourceHash? }) → { glb, hit, key, converted?, hashMs, totalMs }`。鍵＝`<sha256(來源)>.<kind>.<sha256(轉換器版本|選項)前 12 碼>.glb`；轉換器版本（`STEP_CONVERTER_VERSION`／`WRL_CONVERTER_VERSION`）變動時舊快取自然失效。
  - 同一個鍵的併發請求共用一次轉換（進度扇出）；全部呼叫端都取消才中止底層轉換。命中時驗證 GLB 檔頭，損毀則刪除並重轉；儲存層錯誤只通知 `onError`，不影響轉換結果。
  - `sourceHash` 可傳入呼叫端已知的 SHA-256 以省去雜湊（100 MB 約 0.15–0.4 s）。
  - `invalidate(source, kind, opts)`。
- `CacheStorage { get, put, delete }`：`MemoryCacheStorage(maxBytes?)`（LRU，測試與 demo 用）、`createVfsCacheStorage(webos.fs, dir)`（存到使用者 VFS，如 `.webos-cache/models`；`put` 會複製資料，因為 SDK 的 `fs.write` 會轉移 buffer）。

### GLB／WRL

- `writeGlb(model: Model3D, { generator?, extras? }) → Uint8Array`：positions／normals／indices（≤65535 頂點用 16 位元索引）、每個 mesh 一個材質（相同材質去重，`baseColorFactor` 線性 RGB，alpha<1 → BLEND，doubleSided）、節點名稱與矩陣；`asset.extras.webos = { units: 'mm', upAxis: 'Z', source, converter }`。輸入不合法（NaN、索引越界、長度不符）丟 `RangeError`。
- `validateGlb(bytes) → string[]`（空＝通過）：容器、4 位元組對齊、bufferView／accessor 邊界、索引值範圍、POSITION min/max 與資料相符、節點／mesh／材質參照與環。
- `parseWrl(bytes|string, { unitScale = 2.54, limits? }) → { model, warnings }`：Shape／Appearance／Material（diffuseColor、transparency、shininess）／IndexedFaceSet（coordIndex、ccw、normal/normalIndex/normalPerVertex、creaseAngle 平滑）／Transform（translation、rotation、scale、scaleOrientation、center）／Group／Switch／LOD／DEF／USE；PROTO、ROUTE、Script、Inline 等略過（有 warning）。多邊形以耳切法三角化。
  - 不可信輸入：`maxBytes`（256 MiB）、`maxDepth`（128）、`maxNodes`（2,000,000，含 USE 展開）、`maxTriangles`（20,000,000）、`maxFaceVertices`；DEF/USE 指數展開炸彈會在上限處被切斷；格式錯誤一律丟 `WrlError`（有模糊測試）。
  - KiCad 的 `.wrl` 以 **0.1 inch（2.54 mm）** 為單位，所以預設 `unitScale = 2.54`；已用真實 KiCad 3D 庫確認 WRL 與同名 STEP 的邊界框完全一致。
- `mergeByMaterial(model)`：同一節點下材質相同的 mesh 合併（WRL 預設啟用：LQFP-48 的 764 個 Shape → 3 個 mesh、GLB 760 → 248 KB，draw call 大減；STEP 預設不合併，用 `merge: 'material'` 開啟）。

### Viewer3D

```ts
const v = new Viewer3D(container, { theme: 'light' | 'dark', background?, antialias?, gridZ?, preserveDrawingBuffer? });
await v.loadGlb(arrayBufferOrUint8Array);   // 取代舊模型並釋放舊資源；回傳 { meshes, triangles, vertices, materials, bounds, extras }
v.fitToBounds({ view?: 'iso'|'top'|…, includeOverlays?, margin? });  v.setView('top');
v.setTheme('dark');  v.setBackground('#223344' | null | undefined);
v.setWireframe(true); v.setAxesVisible(true); v.setGridVisible(true);
v.overrideMaterials([{ match?: 'name' | /regex/ | fn, color, opacity, metalness, roughness }]);  v.overrideMaterials(null);
v.setClipping({ axis: 'z', offset: 1.2, flip?: false });  v.setClipping(null);
v.setMeasureMode(true);  v.getMeasurement();  v.clearMeasurement();   // 點兩點 → mm 距離；吸附頂點／邊
v.setTransform({ offset: [x,y,z], rotation: [rx,ry,rz], scale: [sx,sy,sz] });
const remove = v.addOverlay(group3dObject);   // 世界座標的疊加物件（例如焊盤外框）；不受 setTransform 影響
v.pick(x, y);                                 // 畫布 CSS 像素 → { point, distance, object, meshName, materialName, faceIndex, overlay } | null
v.projectToScreen([x,y,z]);  v.getBounds(includeOverlays?);  v.toBlob();  v.resize();
v.on('load' | 'measure' | 'clip', fn);        // 回傳取消訂閱函式
v.info;                                        // renderer.info 計數：geometries, textures, programs, calls, triangles…
v.dispose();                                   // 見下
```

- 世界座標 **Z 向上、單位 mm**（與 KiCad 3D 座標一致）；相機的 up 是 +Z。`gridZ` 預設 0（板面）。
- 滑鼠：左鍵旋轉、滾輪縮放、右鍵平移；量測模式下「點擊」（移動 <4 px）取點，第三下重新開始；拖曳不會被當成點擊。
- 剖面：材質層級的 clipping plane，只作用在模型（疊加物件與輔助物件不受影響）；被切掉的部分不能被 `pick`／量測選到。沒有封口（cap）——切開後看到的是模型內側。
- `overrideMaterials` 會複製材質而不是修改原材質；傳 `null` 還原並釋放複本。`match` 字串／正規表示式會同時比對 mesh 名稱與材質名稱（STEP 材質名稱是 `#rrggbb`，WRL 是 DEF 名稱，例如 `PIN-01`）。
- `addOverlay(obj, { dispose = true })`：預設檢視器擁有該物件，移除或 `dispose()` 時會釋放其幾何與材質；傳 `{ dispose: false }` 表示由呼叫端管理。
- 繪製是按需的（相機變動／狀態改變時排程 rAF）；測試可用 `renderNow()`。
- `dispose()`：取消 rAF、斷開 ResizeObserver、移除 canvas 與 OrbitControls 的全部監聽（已用 CDP 確認 canvas 上監聽器歸零）、釋放模型／覆寫／疊加／輔助物件的幾何、材質與貼圖、`renderer.dispose()` + `forceContextLoss()`、移除 canvas。可重複呼叫。
- 光栅化拾取沒有 BVH：百萬級三角形的單次 `pick` 為線性掃描（約數十到上百毫秒），只用在點擊，不要放在 pointermove。

### 模型變換（KiCad 語意）

對應封裝檔的 `(model "path" (offset (xyz x y z)) (scale (xyz sx sy sz)) (rotate (xyz rx ry rz)))`（KiCad 6+：offset 單位 **mm**；KiCad 5 的 `(at …)` 是 inch，轉入時請自行 ×25.4）：

```
M = T(offset) · Rz(−rz) · Ry(−ry) · Rx(−rx) · S(scale)       // 角度為度；先縮放、再依 X→Y→Z 旋轉、最後平移
```

等同 KiCad 3D 檢視器的 `glTranslate(offset); glRotate(−rz, Z); glRotate(−ry, Y); glRotate(−rx, X); glScale(scale)`。座標系是 **X 右、Y 上、Z 上**（封裝的 3D 座標）：焊盤座標（y 向下為正）要把 y 取負再當成這裡的 Y。`kicadModelMatrix()` 是純數學版本（有單元測試，並與 three.js 的矩陣合成逐項比對）。

> 這一段語意依 KiCad 公開行為與 3D 檢視器行為重新實作，尚未與真 KiCad 3D 檢視器做逐像素比對；Phase 14 驗收（QFN-48 位置一致）時請以 `kicad-cli pcb export` 或 3D 檢視器實測確認符號（特別是 offset 的 Y 與旋轉的正負號），若有出入只需改 `math.ts` 的 `kicadModelMatrix` 一處。

### 單位與座標

STEP 與 WRL 轉出的 GLB 一律是 **mm、Z 向上、不做軸向轉換**（glTF 規範預設 Y 向上，所以通用 glTF 檢視器會看到模型「躺著」；本套件的檢視器知道 `upAxis: 'Z'`）。STEP 顏色由 occt-import-js 提供線性 RGB，直接進 `baseColorFactor`；WRL 的 sRGB `diffuseColor` 轉線性。

## 效能與限制（實測，見下表）

- STEP 讀取速度約 **0.3–1 MB/s**（OpenCascade 的 STEP 讀取／修復在 WASM 裡很慢；與三角化品質無關，`quality: 'draft'` 幾乎不會變快）。轉換在 Worker 中進行，UI 不凍結，可取消。
- **WASM 記憶體上限 2 GiB 是 occt-import-js 預建 .wasm 的限制**：本機實測，合成的密集 B-rep STEP 約 10 MB 可轉（峰值 RSS ≈ 1.2–1.5 GB），32 MB 時 WASM 堆積撐到 2 GiB 後 OpenCascade **不報錯、只回傳沒有三角形的 mesh**。本套件偵測此情況並丟出明確的 `StepError`（「…WASM memory limit (2 GiB) was exhausted…」）。所以「100 MB STEP」在這個函式庫上**做不到**（見已知缺口），100 MB 等級的 UI 不凍結／可取消／快取，是用 93 MB 的 WRL 驗證的。
- 轉完超過 16 MB 的 STEP 後 Worker 會丟掉 WASM 實例（記憶體只增不減），下次再載入；WASM 執行期錯誤之後也會丟掉重載。
- 快取命中：只做雜湊＋儲存層讀取（不做轉換），100 MB 來源雜湊約 0.15–0.4 s。

## 測試

- 單元測試（`cd web && npm test`）：GLB 寫入器／驗證器、WRL（含模糊測試與炸彈）、STEP（真 OpenCascade WASM，Node 載入）、快取、轉換器＋Worker 池（假 Worker）、數學、Vite 外掛（在**禁止 eval 的 vm context** 實際執行修補後的 glue，結果與原版逐位元一致；未修補版本確實會丟 `EvalError`）、VFS 儲存、夾具。
- 本機真實檔案（選用）：把 KiCad 3D 檔放在 `~/kicad-corpus/3d/`（或設 `WEBOS_3D_CORPUS`），`step.test.ts`／`wrl.test.ts` 會多跑這些檔案；沒有該目錄時自動略過。KiCad 3D 庫是 CC-BY-SA 4.0（含設計使用例外），**只用於測試，不入庫**。
- 瀏覽器驗證：`demo/e2e.mjs`（需另外安裝 playwright，見檔頭）。檢查軌道／縮放／平移、拾取、剖面、量測、變換、材質覆寫、GLB 重新解析、資源洩漏（renderer.info 回到基準）、dispose、CSP 違規。

### 在嚴格 CSP 下驗證

```sh
cd web && npx vite build --config packages/model3d/demo/vite.config.ts --outDir /path/to/out
# 用任何靜態伺服器提供 /path/to/out，並加上 cmd/gateway/static.go 的 webCSP 標頭（script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self' …）
```

示範頁：`cd web && npx vite --config packages/model3d/demo/vite.config.ts`（開發）。

## 授權

`occt-import-js`（LGPL-2.1，使用者已明確核准）與 `three`（MIT）；細節與 LGPL 注意事項見 `docs/licenses-fragments/phase14-model3d.md`。

## 已知缺口

- STEP：受 2 GiB WASM 限制（見上）。若要處理更大的檔案，需要自行以 `MAXIMUM_MEMORY=4GB` 重新建置 occt-import-js（會變成修改過的 LGPL 二進位，要提供對應原始碼），或在後端轉檔容器處理；目前未做。
- STEP 只讀幾何與面顏色；不讀材質屬性（金屬度、粗糙度）與紋理，GLB 一律 `metallic 0 / roughness 0.6`。
- WRL：不處理 `IndexedLineSet`、`PointSet`、頂點顏色、貼圖、`Inline`、PROTO 實例；KiCad 的 `.wrl` 不需要這些。
- 檢視器：剖面沒有封口；量測只有兩點距離（沒有角度／面間距）；沒有選取高亮與 BVH 加速拾取；陰影／環境反射未實作。
- KiCad 模型變換語意尚未與真 KiCad 比對（見上）。
- 示範頁的快取只用記憶體；VFS 版需要在真實 App 內以 SDK 驗證（本套件以假 VFS 單元測試）。
