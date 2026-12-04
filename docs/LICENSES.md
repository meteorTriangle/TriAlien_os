# 第三方套件授權

新增依賴時在表格最後加一列（只加不改）。授權必須是寬鬆授權，不使用 GPL／AGPL／商業授權的套件。

| 套件 | 版本 | 授權 | 用途 | 來源 |
|---|---|---|---|---|
| clipper2-wasm | 0.4.0 | BSL-1.0（Boost Software License，寬鬆） | Clipper2 的 WebAssembly 版：多邊形布林運算與位移（`web/packages/geom`） | https://www.npmjs.com/package/clipper2-wasm（上游：https://github.com/AngusJohnson/Clipper2，BSL-1.0） |
| @types/emscripten | 1.41.6 | MIT | clipper2-wasm 的相依套件（只有型別，不進入建置輸出） | https://www.npmjs.com/package/@types/emscripten |
| KiCanvas（預建 bundle `kicanvas.js`） | 2026-04-28 版（sha256 `ca910f25…865ab7`，取自 https://kicanvas.org/kicanvas/kicanvas.js） | MIT（含 Earcut ISC、Newstroke CC0／MIT-like＋OFL 字形、Material Symbols Apache-2.0、Nunito／Bellota OFL） | 檢視 `.kicad_sch`／`.kicad_pcb`（`web/public/vendor/kicanvas/`，原樣放置，授權檔 `LICENSE.md` 同目錄；散佈時必須保留） | https://github.com/theacodes/kicanvas |
| Material Symbols Outlined（子集字型 `material-symbols-outlined.subset.woff2`） | 0.48.2（npm `material-symbols`） | Apache-2.0（授權全文 `web/public/vendor/kicanvas/LICENSE-material-symbols.txt`） | KiCanvas 的圖示字型；原本由 Google Fonts 載入（CSP 禁止，且前端不直連第三方），改用只含 KiCanvas 所用圖示的本機子集（約 250 KB）。以 `subset-font` 產生（建置工具，一次性，不進入專案依賴） | https://github.com/marella/material-symbols |
| kicad/kicad Docker 映像 | 10.0.8（digest `sha256:3f4a0178…cc34`） | GPL-3.0（KiCad 本體；**只作為外部程式執行**，不連結、不散佈、不複製其程式碼） | 開發機／CI 的 `kicad-cli` 來源（`scripts/kicad-cli-docker.sh`）；正式環境改裝系統套件的 `kicad-cli` 即可。KiCad 為使用者自行安裝的選配外部工具 | https://hub.docker.com/r/kicad/kicad |
| pdfjs-dist（pdf.js） | 6.4.299 | Apache-2.0 | PDF 解析與繪製（`web/apps/pdf`）；在自己的 Web Worker 執行，worker 與資料檔由本站同源提供 | https://github.com/mozilla/pdf.js |
| pdf.js 隨附資料檔（`public/vendor/pdfjs/`，由 `web/scripts/copy-pdfjs.mjs` 在 dev／build 前從 pdfjs-dist 複製，不進版本控制） | 同 pdfjs-dist | OpenJPEG：BSD-2-Clause；qcms：MIT；JBIG2：BSD-3-Clause（PDFium）與 Apache-2.0；標準字型 Foxit（`LICENSE_FOXIT`）與 Liberation（`LICENSE_LIBERATION`，SIL OFL）；CMap／ICC：Apache-2.0／Adobe 授權（見 pdfjs-dist 內各 LICENSE 檔，複製時一併放在同目錄） | JPEG2000／色彩管理／JBIG2 的 WASM、標準 14 字型、CJK CMap | 同上 |
| occt-import-js | 0.0.23 | **LGPL-2.1**（內含 OpenCascade Technology，授權 LGPL-2.1 加 OCCT 例外；**使用者已明確核准**此例外於「寬鬆授權」守則） | STEP/STP → 三角網格（OpenCascade 的 WebAssembly 版），在 Web Worker 內執行、第一次轉 STEP 時才懶載入（`web/packages/model3d`） | npm：https://www.npmjs.com/package/occt-import-js；原始碼：https://github.com/kovacsv/occt-import-js（0.0.23 版；內含建置腳本與 OpenCascade 原始碼的取得方式）；OpenCascade：https://github.com/Open-Cascade-SAS/OCCT |
| three（three.js） | 0.187.0 | MIT | 3D 檢視器（`Viewer3D`）；只用 ES module 版，具名匯入（可 tree-shaking），`GLTFLoader`／`OrbitControls` 取自 `three/examples/jsm` | https://github.com/mrdoob/three.js |
| @types/three | 0.187.0 | MIT | three 的型別（devDependency，不進入建置輸出）；其相依 `@dimforge/rapier3d-compat`（Apache-2.0）、`@tweenjs/tween.js`、`@types/stats.js`、`@types/webxr`、`fflate`、`meshoptimizer` 皆為 MIT／Apache-2.0，只有型別用途 | https://www.npmjs.com/package/@types/three |

## occt-import-js（LGPL-2.1）的遵循方式

- **未修改的二進位**：`occt-import-js.wasm`（OpenCascade 編譯成的 WebAssembly）原封不動，以**獨立檔案**輸出為 `assets/occt-import-js-<hash>.wasm`，執行時由 Worker 以 `fetch` 載入（與主程式「動態連結」的關係），不是靜態內嵌進我們的程式。使用者可以自行以同名檔案取代它（重新建置時換掉 `node_modules/occt-import-js` 即可）。
- **JS glue 有一個建置期修改**：為了在 Gateway 的 CSP（沒有 `'unsafe-eval'`）下執行，`web/packages/model3d/vite-plugin.ts` 在建置時把 glue（`occt-import-js.js`）裡兩處 `Function(...)` 呼叫換成行為等價的閉包版本（修改範圍只有這兩處；原版與修改版的輸出經測試逐位元一致）。修改後的 glue 以獨立檔案輸出（`assets/occt-import-js-<hash>.js`），其修改部分（`vite-plugin.ts` 內的 `NO_EVAL_INVOKER_SRC`／`NO_EVAL_METHOD_CALLER_SRC`）同樣以 LGPL-2.1 授權散佈，原始碼就在本專案的版本控制中。
- **授權全文與來源**：建置輸出（有 occt .wasm 時）自動附上 `vendor/licenses/occt-import-js.LGPL-2.1.txt`、`vendor/licenses/opencascade.LGPL-2.1.txt`（以及 `three.MIT.txt`）；對應原始碼取得方式見上表「來源」欄（occt-import-js 與 OpenCascade 的公開倉庫，版本以 `web/package.json` 鎖定的 0.0.23 為準）。介面「關於」類頁面日後應列出此依賴與授權連結。
- **使用範圍**：只用於讀取使用者自己提供的 STEP 檔；不改動 OpenCascade 的原始碼或重新編譯。若日後需要自行重編（例如把 WASM 記憶體上限提高到 4 GiB），該二進位即成為修改版，必須同時提供對應的完整原始碼與建置方式。

## KiCad 官方函式庫（部署時下載，不入庫、不在映像中）

`kicad-libs`（`cmd/kicad-libs`，compose 的一次性服務）在部署時從 https://gitlab.com/kicad/libraries 下載 `kicad-symbols`、`kicad-footprints`（選用 `kicad-packages3D`）的指定版本到部署者的資料目錄（`data/kicad/`），D12A-25。

- **授權**：CC-BY-SA 4.0，含 KiCad 的設計使用例外（以這些庫產生的電路圖、電路板與製造檔不受 CC-BY-SA 約束）。各庫的 `LICENSE.md` 與庫放在一起（`kicad:/symbols/LICENSE.md`、`kicad:/footprints/LICENSE.md`、`kicad:/3dmodels/LICENSE.md`）。
- **不散佈**：repo 與映像都不含這些檔案；是每個部署者在自己的機器上下載。部署者以 `WEBOS_KICAD_LIBS=none` 關閉。
- **轉換**：符號庫依 kicad-symbols 的 `tools/kicad_lib_pack.py` 的規則合併成單檔（我們以 Go 重寫該規則，沒有複製其程式碼；輸出與 KiCad 安裝的檔案逐位元組相同），內容不修改。另產生只含名稱、說明、關鍵字的索引（`kicad:/.webos/symbols-index.json`）。

## 測試用資料（不入庫）

KiCad 官方 3D 庫（https://gitlab.com/kicad/libraries/kicad-packages3D，CC-BY-SA 4.0 含設計使用例外）的少量 `.step`／`.wrl` 檔僅下載到本機 `~/kicad-corpus/3d/` 供選用的本機測試與效能量測，**不放進版本控制、不隨系統散佈**；單元測試只使用手寫的小型夾具（`web/packages/model3d/fixtures/`）。

## Phase 12：eda-core


- **沒有新增任何第三方依賴。** 解析器、序列化、格式、連通性引擎全部手寫（只依賴專案內的 `@webos/worker`、`@webos/cmd`）。KiCad 的檔案格式依公開的檔案格式文件與對官方語料的觀察實作，**沒有複製 KiCad 的 C++ 程式碼**（KiCad 為 GPL-3.0）。
- **測試語料（不在 repo 內、不散佈）**：`~/kicad-corpus` 取自 `kicad/kicad:10.0.8` Docker 映像的 `/usr/share/kicad/{symbols,footprints,demos,template}`。KiCad 官方函式庫為 CC-BY-SA 4.0（含設計使用例外），範例專案各有其授權；僅在本機用於往返與連通性測試，不放進 repo、不隨系統散佈。
- **`kicad-cli`**（oracle，GPL-3.0）：只當外部程式執行（`scripts/kicad-cli-docker.sh`），不連結、不複製其程式碼；測試需要設定 `WEBOS_TEST_KICAD_CLI` 才會執行。
