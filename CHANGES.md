# 需求變更通知（給正在開發中的 agent）

> 新版 `PLAN.md`（v2）已取代舊的 `PLAN.md` 與 `PLAN2.md`。
> 本文件說明：變了什麼、你目前的程式碼要怎麼改、改完如何接續。
> **原則：不重做已完成且仍符合新規格的工作；只補修差異。**
>
> **v2.1 更新**：Office（Phase 20）已改為前端原生編輯，目標是好用並相容 Google Docs／LibreOffice／OpenOffice 與 MS Office 常見功能，**不再使用 OnlyOffice／Collabora，也不需要後端 Office 服務**。若你先前讀過含 OnlyOffice 的版本，以本次內容為準；這項變更不影響 R1–R9 補修。

## 1. 變更摘要

| # | 變更 | 影響 |
|---|---|---|
| C1 | 新增**服務生命週期管理**：所有服務依 `service.yaml` 由 `service-manager` 啟停，支援 `on_demand`、閒置自動停止、App 開關連動（lease）、記憶體預算 | 新增 Phase 3A；Phase 4–9 小幅修改 |
| C2 | **不使用 Docker Compose**；原生 Go 服務用 `process` 驅動，重型第三方用 `docker` 驅動（Engine API），遠端用 `remote` 驅動 | 設計決策，見 PLAN.md §5 |
| C3 | 【v2.1】Office 採**前端原生編輯**，以好用與相容主流辦公軟體為目標，不追求 MS Office 完全一致；不內建 OnlyOffice／Collabora；僅選配 `convert-service`（headless LibreOffice）做舊格式轉檔 | Phase 20 重寫 |
| C4 | **合併計畫**：Stage 1（Phase 0–10）＋Stage 2（Phase 11–21）＋Stage 3 概要（Phase 22–28） | 單一 `PLAN.md` |
| C5 | Phase 10 縮減為「KiCanvas 檢視＋`kicad-cli` 匯出」；原生原理圖／PCB 編輯併入 Stage 2 的 Phase 13–16 | 若已開始 Phase 10 步驟 3、4，需停止並轉移 |
| C6 | 新規則：每個新服務必附 `service.yaml`，預設 `on_demand`；不得自行啟動或管理其他服務行程 | 全面適用 |

## 2. 接續程序（照順序執行）

1. **收尾**：完成目前進行中的小工作，使專案處於「可編譯、測試通過」狀態；若使用 git，先 commit 一次（訊息註明「v2 變更前快照」）。
2. **閱讀**：完整閱讀新版 `PLAN.md`，特別是 §4（架構）、§5（服務生命週期）、Phase 3A、Phase 20。
3. **盤點**：讀 `docs/PROGRESS.md` 與實際程式碼，判斷各 Phase 的真實狀態（以程式碼與測試為準，不只看文件），寫入 `docs/MIGRATION.md`，格式如下：

   | Phase | 狀態（完成／部分／未開始） | 需補修項目（對應第 3 節） |
   |---|---|---|

4. **補修**：依第 3 節清單，只處理你已完成或進行中的 Phase 所對應的項目。**補修順序固定：R1 → R2（最優先）→ R3 → … → R9。**
5. **驗收**：每個補修項目完成後，執行 `make test`；R2 完成後必須通過 Phase 3A 的全部驗收；結果寫入 `docs/PROGRESS.md`。
6. **接續**：補修全部完成後，從新版 `PLAN.md` 中下一個未完成的 Phase 繼續。**補修完成前不要開始新的 Phase。**

## 3. 補修清單

### R1（若已完成 Phase 0）：服務 manifest 基礎
- 建立 `services/` 目錄與 `service.yaml` 的 JSON Schema，以及驗證工具。
- Makefile 新增 `make build-manager`。
- 為現有每個服務建立 `services/<id>/service.yaml`（`runtime: process`），先照現況填寫：`exec`、`socket`、`health`、`memory_mb` 估值。

### R2（若已完成 Phase 3；**最優先**）：實作 Phase 3A
- 完整依 `PLAN.md` 的 Phase 3A 與 §5 實作 `cmd/service-manager`、`internal/svcmgr`、`proto/servicemanager`。
- 若程式中已有自己寫的行程啟動／監控邏輯：**遷移**到 service-manager 的 `process` 驅動，**不要兩套並存**；遷移後刪除舊邏輯。
- 通過 Phase 3A 全部驗收後再繼續。

### R3（若已完成 Phase 4）：fs-service 與 Gateway
- fs-service 的 `service.yaml` 設為 `start_mode: always`。
- Gateway 的 gRPC 呼叫改經 `ServiceClient`（`Ensure` → 等 ready → 呼叫）；socket 路徑改由 manifest 取得，**移除寫死的路徑**。
- 確認大檔上傳下載仍由 Gateway 直接串流、不經 gRPC。

### R4（若已完成 Phase 5）：job-service 與 WebSocket
- job-service 為 `always`；任務執行期間對相關服務持有 lease，結束或取消即釋放。
- WebSocket 新增 `service.state` 事件（由 service-manager `Watch` 轉接）。
- 新增測試：任務執行中，其依賴的 on-demand 服務不會被閒置停止。

### R5（若已完成 Phase 6）：sys-service、term-service
- 兩者改為 `on_demand`，設定 `idle_timeout`。
- term-service：存在開啟中的 pty session 時，服務必須回報「使用中」，不得被閒置停止；全部 session 關閉後才開始倒數。
- 新增測試：關閉所有 session 並過 `idle_timeout` 後，服務行程消失。

### R6（若已完成 Phase 7）：前端 App 啟動流程
- App 開啟 → `Acquire` 其 `used_by` 服務 → 顯示「啟動中」畫面（依 `service.state`）→ ready 後載入；關閉視窗 → `Release`；加入心跳。
- 處理失敗情境：啟動逾時、`RESOURCE_EXHAUSTED`（記憶體不足）、服務 `failed`，皆顯示可理解的訊息與重試按鈕。

### R7（若已完成 Phase 8）：服務管理員 App
- 新增「服務管理員」App：服務列表、狀態、記憶體／CPU、日誌；手動啟動／停止／重啟；切換 `start_mode`；記憶體預算使用量。僅限 admin。

### R8（若已完成 Phase 9）：部署與量測
- systemd unit 加入 service-manager（啟動順序：service-manager → Gateway）。
- 安裝腳本確保 manifest 目錄為 root 擁有且不在任何 VFS volume 內。
- 在 RPi4 重新量測：所有 on-demand 服務停止時的常駐總記憶體（目標 < 150 MB）；依序開啟各 App 的記憶體曲線。

### R9（若已開始 Phase 10 步驟 3 或 4）
- 停止並保留已寫的程式碼於 `experimental/` 或分支，**不要刪除**；新版計畫中這些工作在 Stage 2 的 Phase 12–16 以 `eda-core` 為基礎重做。
- Phase 10 只保留：KiCanvas 檢視、`kicad-cli` 匯出。

## 4. 後續 Phase 的新增要求（影響你之後的工作）

- **Phase 11 起**的每個新服務（eda-service、git-service、convert-service 等）都要附 `service.yaml`，預設 `on_demand`，並宣告 `used_by_apps`。
- **Phase 20（Office）**採前端原生編輯，**不要**引入 OnlyOffice、Collabora 或任何後端 Office 服務；開工第一步是評估 Univer 等開源核心能否涵蓋 Sheets／Docs／Slides，結果寫入 `DECISIONS.md`。
- 引入任何 GPL／AGPL／商業授權套件前需使用者同意。

## 5. 衝突處理

- 新舊規格衝突時，**以新版 `PLAN.md` 為準**。
- 已完成的程式與新規格有出入但不影響功能時，記入 `DECISIONS.md` 並排入補修，不要中斷目前作業。
- 無法判斷時，選最簡單且可逆的做法並記錄，不要停下來等待。

## 6. 完成回報格式

補修完成後，在 `docs/PROGRESS.md` 新增一節「v2 遷移」，列出：
- 已完成的補修項目（R1–R9）與對應 commit
- Phase 3A 驗收結果
- 目前常駐記憶體與各服務啟動時間
- 下一個要做的 Phase
