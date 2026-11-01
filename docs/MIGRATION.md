# v2 遷移盤點（`CHANGES.md` 第 2 節步驟 3）

> 狀態以**程式碼與測試**為準。盤點時間：Phase 10／11 開工前；「現況」欄記錄本次工作完成的部分。
> 範圍決定（使用者確認）：先做 Phase 3A 的最小可用版與 R1，再做 Phase 10、11；其餘補修（R3–R9 的完整版）排在後面。

| Phase | 盤點時狀態 | 需補修項目 | 現況 |
|---|---|---|---|
| 0 專案骨架 | 完成 | **R1**：`services/`、JSON Schema、驗證工具、`make build-manager` | ✅ 已補修：`services/service.schema.json`、`service-manager validate`、`make validate-manifests`／`build-manager`；為 fs／job／sys／term／eda 各建 `service.yaml`；schema 與 Go 結構以測試保持同步 |
| 1 VFS | 完成 | — | — |
| 2 驗證與權限 | 完成 | — | — |
| 3 事件匯流排與註冊 | 完成 | — | — |
| **3A 服務管理器** | **未開始** | **R2**（最優先）：完整實作 | ✅ 最小可用版完成：`proto/servicemanager`、`internal/svcmgr`、`cmd/service-manager`（process 驅動、狀態機、lease＋心跳逾時、閒置停止、依賴、重啟退避、記憶體預算＋LRU 淘汰、manifest 驗證與惡意 manifest 拒絕、SO_PEERCRED、Gateway `ServiceClient`）。⏳ 尚缺：docker／remote／systemd 驅動（驗證規則已就位，啟動時回「尚未支援」）、systemd transient scope 資源限制（目前以 RSS 取樣強制 `memory_limit_mb`）、RPi4 實測 |
| 4 fs-service 與 Gateway | 完成 | **R3**：fs `always`、Gateway 經 `ServiceClient`、移除寫死路徑 | 🔶 fs-service manifest 為 `always` ✅；Gateway 對 fs／job／sys／term 仍以 `cfg.SocketPath()` 直連（這些都是 always 服務，路徑與 manifest 相同）；`ServiceClient` 目前只用於 eda-service。大檔上傳下載仍由 Gateway 直接串流 ✅ |
| 5 WebSocket 與 job-service | 完成 | **R4**：job 持有 lease、`service.state` 事件、對應測試 | 🔶 `service.state` 事件 ✅（Gateway 轉接 manager `Watch`，一般使用者只看得到有 `used_by_apps` 的服務）；`eda.export` 任務執行期間持有 eda-service lease（含心跳、遺失後重新取得、取消／失敗時釋放）✅，並有「執行中不被閒置停止」測試。尚缺：通用的「任務宣告依賴服務」機制（目前只有 eda.export 手動持有） |
| 6 sys／term | 完成 | **R5**：改 `on_demand`、pty 使用中回報 | ⏳ 未做。`sys-service`、`term-service` 的 manifest 暫為 `always`（Gateway 仍直接連線，改 `on_demand` 會讓它們不被啟動）；manifest 內有 TODO |
| 7 前端桌面殼層 | 完成 | **R6**：App 啟動流程（Acquire／啟動中畫面／Release／心跳／錯誤處理） | 見 PROGRESS.md「Phase 10」 |
| 8 基礎 App | 完成 | **R7**：服務管理員 App | ⏳ 未做（Gateway `GET /api/services` 已提供列表資料；admin 可看到記憶體／CPU／lease） |
| 9 強化與發布 | 部分（有 systemd unit、安裝腳本、smoke 腳本；範本／備份／HTTPS 指南／RPi4 量測未做） | **R8**：unit 加入 service-manager、manifest 目錄權限、RPi4 重新量測 | 🔶 `webos-manager.service` 已加入（After／Requires gateway），舊的 fs／job／sys／term 個別 unit 已移除（避免兩套並存），`install-service.sh` 會移除舊 unit 並先驗證 manifest；manifest 目錄的信任檢查在 service-manager 啟動時強制（root 或目前使用者擁有、非 world-writable、不在任何 VFS volume 內）。⏳ RPi4 實測未做（`scripts/measure-memory.sh` 已備妥，在 RPi4 上執行即可） |
| 10 KiCad 初步整合 | 未開始 | **R9**：沒有已開始的步驟 3／4，不需處理 | ✅ 見 PROGRESS.md |
| 11 共用基礎設施 | 未開始 | — | ✅ 見 PROGRESS.md |

## 補修順序紀錄

R1 → R2（最小可用版）→（R3 部分、R4 部分、R6 前端啟動流程、R8 部分隨 Phase 10 一併完成）。R5、R7 與 R2／R3／R4／R8 的其餘部分留待後續；R9 無需處理。
