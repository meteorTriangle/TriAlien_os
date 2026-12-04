# v2 遷移盤點（`CHANGES.md` 第 2 節步驟 3）

> 狀態以**程式碼與測試**為準。盤點時間：Phase 10／11 開工前；「現況」欄記錄本次工作完成的部分。
> 範圍決定（使用者確認）：先做 Phase 3A 的最小可用版與 R1，再做 Phase 10、11；其餘補修（R3–R9 的完整版）排在後面。

| Phase | 盤點時狀態 | 需補修項目 | 現況 |
|---|---|---|---|
| 0 專案骨架 | 完成 | **R1**：`services/`、JSON Schema、驗證工具、`make build-manager` | ✅ 已補修：`services/service.schema.json`、`service-manager validate`、`make validate-manifests`／`build-manager`；為 fs／job／sys／term／eda 各建 `service.yaml`；schema 與 Go 結構以測試保持同步 |
| 1 VFS | 完成 | — | — |
| 2 驗證與權限 | 完成 | — | — |
| 3 事件匯流排與註冊 | 完成 | — | — |
| **3A 服務管理器** | **未開始** | **R2**（最優先）：完整實作 | ✅ 最小可用版完成：`proto/servicemanager`、`internal/svcmgr`、`cmd/service-manager`（process 驅動、狀態機、lease＋心跳逾時、閒置停止、依賴、重啟退避、記憶體預算＋LRU 淘汰、manifest 驗證與惡意 manifest 拒絕、SO_PEERCRED、Gateway `ServiceClient`）。✅ 2026-12-04：docker／remote／systemd 驅動與 process 驅動的 systemd transient scope 資源限制（DR-10～DR-13）。⏳ 尚缺：RPi4 實測（R8） |
| 4 fs-service 與 Gateway | 完成 | **R3**：fs `always`、Gateway 經 `ServiceClient`、移除寫死路徑 | ✅ fs-service `always`；Gateway 對 fs／job／sys／term／git 全部經 `ServiceClient.Lazy`（每次呼叫前 `Ensure`，socket 由 manager 回報），不再寫死路徑（DECISIONS DR-4）；大檔上傳下載仍由 Gateway 直接串流（`smoke-fs.sh` 1 GiB 實測 VmHWM 不變） |
| 5 WebSocket 與 job-service | 完成 | **R4**：job 持有 lease、`service.state` 事件、對應測試 | ✅ `service.state` 事件；通用的 `jobs.WithServices`（任務宣告依賴服務，執行期間持有 lease，結束／失敗／取消時釋放；DR-7），`eda.export` 改用同一個 `svcmgr.LeaseHolder`；「執行中不被閒置停止」測試 |
| 6 sys／term | 完成 | **R5**：改 `on_demand`、pty 使用中回報 | ✅ 兩者 `on_demand`（idle 5m／10m）；服務以 `svcmgr.UsageReporter` 自己回報使用中（進行中的串流 RPC → lease `self:<id>`；DR-5）。測試：`TestRealUsageReporterKeepsServiceUntilAllSessionsClose`；`smoke-sys-term.sh` 實測 session 開著超過 2× idle 不停止、關閉後 3.0 秒行程消失。sys 因桌面系統匣常駐訂閱，只在所有桌面關閉後停止（DR-6） |
| 7 前端桌面殼層 | 完成 | **R6**：App 啟動流程（Acquire／啟動中畫面／Release／心跳／錯誤處理） | 見 PROGRESS.md「Phase 10」 |
| 8 基礎 App | 完成 | **R7**：服務管理員 App | ✅ `apps/services`（DR-8）；Gateway 管理端點；`start_mode`／閒置逾時覆寫會保存（DR-9）。瀏覽器實測（真 Gateway＋service-manager、CSP）：啟動、停止（含必需服務警告）、改啟動方式、改閒置逾時（含格式驗證）、日誌、一般使用者被拒；0 個 console 錯誤與 CSP 違規；重啟 service-manager 後覆寫仍有效 |
| 9 強化與發布 | 部分（有 systemd unit、安裝腳本、smoke 腳本；範本／備份／HTTPS 指南／RPi4 量測未做） | **R8**：unit 加入 service-manager、manifest 目錄權限、RPi4 重新量測 | 🔶 `webos-manager.service` 已加入（After／Requires gateway），舊的 fs／job／sys／term 個別 unit 已移除（避免兩套並存），`install-service.sh` 會移除舊 unit 並先驗證 manifest；manifest 目錄的信任檢查在 service-manager 啟動時強制（root 或目前使用者擁有、非 world-writable、不在任何 VFS volume 內）。⏳ RPi4 實測未做（`scripts/measure-memory.sh` 已備妥，在 RPi4 上執行即可） |
| 10 KiCad 初步整合 | 未開始 | **R9**：沒有已開始的步驟 3／4，不需處理 | ✅ 見 PROGRESS.md |
| 11 共用基礎設施 | 未開始 | — | ✅ 見 PROGRESS.md |

## 補修順序紀錄

R1 → R2（最小可用版）→（R3 部分、R4 部分、R6 前端啟動流程、R8 部分隨 Phase 10 一併完成）→ R3、R4、R5 完成（2026-12-04）。R7 完成（2026-12-04）。R2 其餘（docker／remote／systemd 驅動、scope 資源限制）完成（2026-12-04）。剩餘：R8 的 RPi4 實測；R9 無需處理。

# v3 盤點（`CHANGES.md` v3 接續程序步驟 3）

> 盤點時間：2026-12-04，v3 規格（`docs/KICAD10_PARITY.md`）定案後、Phase 12A 開工前。狀態以程式碼為準（行數不含 `node_modules`）。
> 處置：**沿用**＝不改或只加功能；**遷移**＝邏輯保留、UI 層改建在 12A 的 KiCad 介面框架上；**替換**＝重寫或廢棄。

## 1. 逐項處置

| 模組 | 規模 | 現況重點 | 處置 | 對應 |
|---|---|---|---|---|
| `packages/eda-core` | 8.8k 行、9 個測試檔 | 格式讀寫（往返 100% token 一致）、`EdaEditor`（可復原命令）、連通性、Worker；無 DOM | **沿用**。缺口列入 13B／15：匯流排群組命名、PCB 連通殘差、`transformAngle` 的符號庫 y 軸錯誤（目前由 `sym-editor/xform.ts` 繞過，13B 修在 eda-core 並移除繞道）、舊格式只升級標頭；Worker 尚未被任何 App 使用（12A 專案管理器第一個用，順便驗證 Vite chunk） | 12A、13B、15 |
| `packages/sch-tools` | 4.9k 行、2 個測試檔＋大量 oracle 工具 | ERC、annotation、junction、BOM、SVG／PDF、搜尋、階層、cross-probe 訊息、`buildScene` 場景建構 | **沿用**模型與檢查邏輯；`render.ts` 的 `Scene` 改為輸出到 12A 的共用畫布層（見 §2-D2）；`xprobe.ts` 的訊息格式併入 12A 的 `BroadcastChannel` 通道 | 12A、13B |
| `packages/sym-editor` | 2.9k 行、2 個測試檔 | 庫管理、腳位表、衍生符號、lint；經 `EdaEditor` 全可復原 | **沿用**。13B 補：多 body style、腳位表 CSV、跳線組 | 13B |
| `apps/schematic` | 1.9k 行（`main.ts` 891） | Canvas 2D 繪圖、自建工具列與對話框（`ui.ts`）、手寫 `keydown`；存檔以 mtime 比對；**無自動儲存**；**原理圖 UI 從未經瀏覽器實測** | **遷移**：`model.ts`（互動狀態機）盡量保留並改接 12A 的工具框架；`main.ts`、`ui.ts` 的版面、工具列、對話框、按鍵處理**替換**為框架元件 | 12A（R10、R11） |
| `apps/symbol-editor` | 1.9k 行（`main.ts` 1159） | Canvas 2D、自建三欄版面、手寫 `keydown`；存檔以 mtime 比對；**無自動儲存**；有 Playwright 煙霧測試 | 同上：`model.ts`（`Drafter`、命中測試、場景）保留，UI 層替換 | 12A（R10、R11） |
| `apps/kicad` | 588 行 | KiCanvas 檢視＋`kicad-cli` 匯出任務 | **替換**為專案管理器 App；KiCanvas 檢視保留為 `preview` 角色（另一個 App id），匯出任務 UI 移到專案管理器（Phase 18 前的替代輸出） | 12A |
| `packages/settings`（`Shortcuts`） | `shortcuts.ts` 約 330 行 | 命令 id↔組合鍵、使用者覆寫、衝突偵測、IME 與輸入框排除；**沒有範圍（scope）、每個命令只有一組鍵、沒有匯入匯出**；目前**沒有任何 EDA App 使用它** | **沿用並擴充**：範圍堆疊（工具內＞編輯器＞全域）、雙鍵、KiCad 動作名稱、`user.hotkeys` 匯入匯出、保留鍵替代規則。解析器已支援 `Ctrl++`、`PgUp`、`Ins`、`Return`，需補 KiCad 鍵名 `Back`、`` ` ``、`~`、`{`、`}`、`\`、`'`、`<`、`/` 的測試 | 12A |
| `packages/cmd` | 676 行 | History／transaction／Selection | **沿用**；12A 加「對話框內復原」所需的巢狀交易（若現有 API 不夠） | 12A |
| `packages/gl2d` | 3.1k 行 | WebGL2 實例化繪圖、R-tree；目前只有 `gl-demo` 使用 | **沿用**；PCB（15）必用。原理圖是否改用見 §2-D2 | 12A、15 |
| `packages/geom` | 688 行 | Clipper2 WASM | **沿用**（覆銅、DRC） | 15 |
| `packages/worker` | 751 行 | Worker 池 | **沿用** | — |
| `packages/model3d` | 4.4k 行、10 個測試檔 | STEP／WRL→GLB、three.js 檢視器 | **沿用**；14／18 擴充成 KiCad 3D 檢視器（快捷鍵見 `KICAD10_HOTKEYS.md` §3、光線追蹤模式）；整合時要加 Vite `model3d()` 外掛 | 14、18 |
| 殼層 `src/wm`、`src/ui.ts` | — | App 在 iframe（`allow` 含 `fullscreen`）；殼層只在 `keydown` 處理 `Escape` 關選單 | **小改**：12A 加「EDA 全螢幕＋Keyboard Lock」（頂層呼叫 `navigator.keyboard.lock()`、把按鍵轉給 iframe）；確認殼層不吃 EDA 的鍵 | 12A |
| Go 端 `internal/eda`、`cmd/eda-service` | — | `kicad-cli` 匯出任務、FTS5 骨架 | **沿用**；18A 加 PCM 代理 | 18、18A |

## 2. 盤點發現的問題與待決事項

- **R10（快捷鍵）現有按鍵與 KiCad 10 衝突**（兩個 App 都是手寫 `keydown`，12A 改用 `Shortcuts` 時一併修正）：

  | App | 現在 | KiCad 10 |
  |---|---|---|
  | 原理圖 | `G` 全域標籤 | `G` 拖曳；全域標籤是 `Ctrl+L` |
  | 原理圖 | `F` 縮放到全部 | `F` 編輯封裝欄位；縮放到全部是 `Home` |
  | 原理圖 | `Backspace` 刪除 | `Back` 是撤銷上一段；刪除只用 `Del` |
  | 原理圖 | `Enter` 完成 | `End` 完成；`Return` 是「點擊」 |
  | 原理圖 | 缺 `M`、`G`、`E`、`U`、`V`、`O`、`S`、`Z`、`C`、`I`、`Ins`、`` ` ``… | 見 `KICAD10_HOTKEYS.md` §1 |
  | 符號編輯器 | `S` 選取、`L` 線、`B` 矩形、`C` 圓、`A` 弧、`W` 多段線、`Z` Bezier | KiCad 符號編輯器繪圖工具**沒有單鍵預設**（`P` 腳位、`T` 文字除外）；手冊只列 `Draw Pins`＝`P`。12A 記錄 `web/packages/kicad-ui/kicad10/` 時確認 |
  | 兩者 | `F` 縮放到全部、`Backspace` 刪除、方向鍵移動選取 | `Home`；`Del`；KiCad 方向鍵是移動游標（`Ctrl`＝快速），平移是 `Shift`＋方向鍵 |

- **規則 11 缺口**：兩個編輯器都**沒有自動儲存**，衝突偵測用 mtime 比對（非原子、非 ETag）。12A 的框架提供共用的「自動儲存＋KiCad 式備份＋衝突偵測」，兩個 App 遷移時一併取得。
- **D1 動作 ID**：KiCad 內部動作名稱（例如 `eeschema.InteractiveDrawing.drawWire`）需要以 KiCad 10.0.8 匯出的 `user.hotkeys` 確認；在拿到之前，12A 先以手冊的英文動作名稱為鍵，取得後一次換成內部名稱。**需要使用者提供 `user.hotkeys`，或在 `kicad/kicad:10.0.8` 容器內產生。**
- **D2 原理圖繪圖後端**：原理圖與符號編輯器目前用 Canvas 2D，PCB 會用 `gl2d`（WebGL2）。建議 12A 定一個共用的「畫布視圖」介面（視圖矩陣、格點、游標、選取框、套索、點編輯器），兩種後端都實作；原理圖先留在 Canvas 2D，大型原理圖（最大的 demo）達不到 PARITY 的 < 50 ms 回應時再改 `gl2d`。決定記入 `DECISIONS.md`。
- **D3 `web/packages/kicad-ui/kicad10/` 的來源**：`kicad/kicad:10.0.8` 映像已在開發機（3.52 GB），`~/kicad-corpus` 也在。12A 第一步先試在容器內以 Xvfb 執行 GUI、自動截圖並讀取選單；不可行時請使用者提供截圖。
- **測試缺口沿用**：原理圖 UI 沒有瀏覽器測試；12A 遷移後以 Playwright 補（快捷鍵實測本來就要做）。

## 3. 結論與接續

- 不需要刪除或封存任何程式；模型層（eda-core、sch-tools、sym-editor、cmd、gl2d、geom、worker、model3d）全部沿用。
- 需要替換的只有三個 App 的 UI 層（約 2.6k 行：`apps/schematic/main.ts`＋`ui.ts`、`apps/symbol-editor/main.ts`、`apps/kicad/main.ts`），在 12A 完成。
- R10、R11 併入 Phase 12A 執行，不另開工作。
- 下一步：Phase 12A。開工前需要 D1（`user.hotkeys`）與 D3（介面記錄方式）的結果；快捷鍵系統擴充可以先做。
