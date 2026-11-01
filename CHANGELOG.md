# Changelog

格式參考 [Keep a Changelog](https://keepachangelog.com/)，版本號遵循語意化版本。各 Phase 的驗收數據與已知缺口見 [docs/PROGRESS.md](docs/PROGRESS.md)。

## [1.0.0] - 2026-11-01

第一個發行版。

### 新增
- **核心**：VFS（路徑安全、權限）、驗證與 Session、事件匯流排與服務註冊、Gateway（REST／WebSocket／靜態前端）、gRPC 內部服務。
- **服務管理器**：依 `services/*/service.yaml` 管理生命週期（on_demand／always、lease、閒置停止、依賴、記憶體預算）。
- **服務**：fs、job、sys、term、eda、git。
- **前端桌面殼層與 App**：檔案管理員、編輯器、媒體／PDF 檢視器、系統監控、終端機、KiCad 檢視／匯出、符號編輯器、原理圖、3D 模型引擎。
- **圖形化 Git（Phase 21）**：狀態／暫存（含 hunk 與行級）／提交、分支／標籤／合併／rebase、commit graph、diff、blame、三方衝突解決器、遠端（clone／fetch／pull／push）、憑證加密儲存、指定 repo 自動同步（輪詢＋webhook）、檢視任意 commit／tag；對惡意 hook／設定的 repo 不執行任何程式碼。
- **部署**：Docker Compose（`gateway`＋`manager`）、Caddy／nginx／cloudflared 範例、備份／還原、`gateway version`／`service-manager version`。
- `make release`：產生 linux/amd64 與 linux/arm64 的發行壓縮檔與 `SHA256SUMS`。

### 已知限制
- HTTPS／SSH 私有 repo 的 GitHub 實測、arm64／RPi4 實測、24 小時 soak 尚未進行。
- STEP 檔超過約 10 MB 無法轉換（預建 OpenCascade WASM 堆積上限）。
- 尚未實作：PCB 編輯器與 Office 套件等後續 Phase（見 PLAN.md）。
