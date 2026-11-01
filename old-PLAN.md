# WebOS 開發計畫（給 AI 開發代理讀的規格書）

> 閱讀順序：先讀「0. 給 AI 的工作規則」，再依「4. 開發階段」由 Phase 0 開始，**一次只做一個 Phase**，完成並通過驗收後才進下一個。

## 0. 給 AI 的工作規則

1. 每個 Phase 開始前，先列出將建立/修改的檔案，再動手。
2. 每個 Phase 結束必須：程式可編譯、測試通過、更新 `docs/PROGRESS.md`（做了什麼、驗收結果、已知問題）。
3. 不要提前實作後面 Phase 的功能；不要加規格沒有的依賴。
4. 安全規則不可妥協：所有路徑操作必須經過 VFS 層；任何檔案存取前必須做權限檢查；禁止直接拼接使用者提供的路徑去呼叫 `os.*`。
5. 遇到規格不明確：選最簡單且可逆的做法，並寫入 `docs/DECISIONS.md`，不要停下來等待。
6. 每個公開函式要有測試；VFS 與驗證模組必須有針對攻擊的測試（路徑穿越、符號連結逃逸、越權）。

## 1. 專案目標

自製類似 ArozOS 的網頁作業系統：瀏覽器中呈現桌面、視窗、檔案管理員與各式 App；後端以 Go 實作，採 Gateway + 微服務架構。**最終（最後一個 Phase）才整合 KiCad 相關功能。**

## 2. 目標環境與限制

- 主要部署：Raspberry Pi 4（4GB RAM，64-bit Linux，arm64），也要能在 x86_64 開發機執行。
- 後端：Go 1.22+，純 Go 依賴為主（可用 `CGO_ENABLED=0` 交叉編譯）。
- 資料庫：SQLite（`modernc.org/sqlite`，純 Go）。
- 閒置記憶體目標：Gateway + 核心服務合計 < 150 MB。
- 前端：TypeScript + 原生 Web（不用大型框架；可用 Vite 建置）。
- 儲存媒體可能是 USB SSD，程式不得假設資料目錄在系統碟。

## 3. 架構

```
瀏覽器 ⇄ (HTTP REST / WebSocket) ⇄ Gateway ⇄ (gRPC over Unix socket) ⇄ 各服務
                                            ├─ fs-service     虛擬檔案系統（核心）
                                            ├─ job-service    背景任務佇列
                                            ├─ sys-service    系統監控
                                            ├─ term-service   終端機（pty）
                                            └─ (最後) eda-service  KiCad 相關
```

### 3.1 Gateway 職責
- 唯一對外入口；負責登入、Session、權限，並把 `user_id`、`groups`、`request_id` 放進 gRPC metadata 傳給各服務（各服務不重複做登入）。
- 大檔上傳/下載由 Gateway 直接串流（支援 HTTP Range、分塊），**不經 gRPC 搬運檔案內容**。
- gRPC server-streaming 轉為 WebSocket 事件推給前端。
- 服務註冊：各服務啟動時向 Gateway 註冊名稱、能力、支援的副檔名；Gateway 提供 `/api/registry` 給前端建立檔案關聯。

### 3.2 虛擬檔案系統（VFS）規則
- 虛擬路徑格式：`<volume>:/<path>`，例如 `user:/Documents/a.txt`、`shared:/Projects`。
- 每個 volume 對應實體根目錄與存取規則（owner、讀/寫/管理 群組）。
- 路徑解析流程：正規化 → 拒絕 `..` 與絕對實體路徑 → 對應實體路徑 → `EvalSymlinks` 後驗證仍在 volume 根目錄內 → 權限檢查。
- 提供操作：stat、list、read（Range）、write（原子寫入：寫暫存檔再 rename）、mkdir、move、copy、delete（可選回收桶）、search。
- 檔案變動事件（create/modify/delete/move）經事件匯流排發出。

### 3.3 協定分工
| 用途 | 協定 |
|---|---|
| 登入、檔案列表、metadata | REST |
| 大檔上傳下載、媒體串流 | HTTP（Range / 分塊） |
| 任務進度、檔案變動、系統監控、終端機 | WebSocket（Gateway ⇄ 瀏覽器） |
| Gateway ⇄ 各服務 | gRPC（Unix domain socket） |

### 3.4 專案目錄結構
```
webos/
├─ proto/                 # .proto 定義（用 buf 管理）
├─ cmd/
│  ├─ gateway/
│  ├─ fs-service/
│  ├─ job-service/
│  ├─ sys-service/
│  └─ term-service/
├─ internal/
│  ├─ auth/               # 密碼雜湊、Session、權限
│  ├─ vfs/                # 虛擬檔案系統核心
│  ├─ eventbus/           # 行程內事件匯流排
│  ├─ registry/           # 服務註冊
│  ├─ jobs/               # 任務佇列
│  └─ common/             # 日誌、設定、request id
├─ web/                   # 前端（TypeScript）
├─ docs/                  # PROGRESS.md、DECISIONS.md
├─ scripts/               # 建置、交叉編譯、部署
└─ PLAN.md
```

## 4. 開發階段

### Phase 0：專案骨架
- 初始化 Go module、`buf` 設定、Makefile（`make build`、`make test`、`make build-arm64`、`make proto`）。
- 統一的設定載入（YAML/環境變數）、結構化日誌、`request_id` 中介層。
- **驗收**：`make build-arm64` 成功；`make test` 通過；Gateway 啟動後 `/healthz` 回 200。

### Phase 1：VFS 核心（最優先、最重要）
- 實作 `internal/vfs`：volume 設定、路徑解析、符號連結檢查、權限檢查、3.2 列出的全部操作。
- 純函式庫階段，**先不接網路**。
- **驗收**：測試涵蓋 `../` 穿越、編碼過的穿越（`%2e%2e`）、符號連結逃逸、越權讀寫、並行寫入同一檔案、原子寫入失敗時不留下半成品；全部通過。

### Phase 2：驗證與權限
- 使用者與群組存於 SQLite；密碼用 argon2id；Session（隨機 token、有效期、可撤銷）；登入失敗節流。
- 權限模型：volume 層級 read/write/admin，供 VFS 呼叫。
- **驗收**：註冊/登入/登出/過期/撤銷測試通過；暴力登入會被限速；無 Session 一律 401。

### Phase 3：事件匯流排與服務註冊
- `eventbus`：發布/訂閱、主題（topic）、每個訂閱者有緩衝與丟棄策略，避免慢客戶端拖垮系統。
- `registry`：服務註冊、心跳、能力宣告（名稱、版本、副檔名、動作清單）。
- **驗收**：模擬服務註冊/斷線偵測；慢訂閱者不阻塞發布者。

### Phase 4：fs-service 與 Gateway 串接（gRPC）
- 在 `proto/` 定義 `FileService`（Stat/List/Mkdir/Move/Copy/Delete/Search，以及變動事件的 server-streaming `Watch`）。
- fs-service 包裝 VFS；Gateway 用 gRPC（Unix socket）呼叫。
- Gateway 提供 REST：`/api/fs/list`、`/api/fs/stat`、`/api/fs/mkdir`、`/api/fs/move`、`/api/fs/delete`；以及 `/api/fs/upload`、`/api/fs/download`（Gateway 直接串流，支援 Range）。
- **驗收**：用 `curl` 完成登入 → 列表 → 上傳 → 下載（含 Range）→ 刪除；上傳 1GB 檔案時 Gateway 記憶體不隨檔案大小成長。

### Phase 5：WebSocket 事件通道與 job-service
- Gateway 提供 `/ws`：驗證後訂閱使用者有權限的事件；把 `Watch` 串流與任務進度轉成 WebSocket 訊息。
- job-service：任務佇列（提交、進度、取消、結果）、併發上限可設定、行程重啟後狀態可恢復。
- **驗收**：在一個視窗改檔案，另一個 WebSocket 連線收到變動事件；長任務可回報進度並可取消。

### Phase 6：sys-service 與 term-service
- sys-service：CPU、記憶體、磁碟、溫度（讀 `/sys/class/thermal`）、網路，週期推送。
- term-service：pty 終端機，WebSocket 二進位傳輸，需 admin 權限，閒置逾時自動關閉。
- **驗收**：前端（或測試客戶端）能即時看到系統數據；終端機可執行指令並正確處理視窗大小調整。

### Phase 7：前端桌面殼層
- 桌面、工作列、視窗管理（拖曳、縮放、最大化、最小化、焦點、Z-order）、右鍵選單、通知。
- App 以 iframe 或模組載入，與殼層透過 `postMessage` 溝通；殼層提供統一的 JS SDK（檔案存取、事件訂閱、開啟檔案）。
- 依 `/api/registry` 動態建立「檔案關聯」。
- **驗收**：登入後看到桌面；可同時開多個視窗；重新整理後可還原視窗配置。

### Phase 8：基礎 App
- 檔案管理員（列表、上傳拖放、重新命名、移動、刪除、右鍵選單）。
- 文字/程式碼編輯器。
- 圖片、影片、音樂檢視（影片用 HTTP Range 串流）。
- 系統監控與終端機 App。
- **驗收**：全程不用 `curl`，只用瀏覽器完成日常檔案管理。

### Phase 9：強化與發布
- 外掛服務範本與開發文件（讓第三方 App 服務能註冊並接上）。
- 備份/還原、systemd unit 檔、一鍵安裝腳本、反向代理與 HTTPS 設定指南。
- 壓力測試（RPi4 上）：記錄記憶體與 CPU 數據。
- **驗收**：在 RPi4 4GB 上連續運行 24 小時無記憶體洩漏。

### Phase 10（最後）：eda-service（KiCad）
由輕到重，每一步獨立驗收：
1. **檢視**：整合 KiCanvas（MIT），雙擊 `.kicad_sch` / `.kicad_pcb` 開啟檢視視窗。
2. **匯出與檢查**：eda-service 以背景任務呼叫 `kicad-cli`（Gerber、PDF、SVG、BOM、DRC、ERC），結果寫回使用者目錄；進度走 job-service。
3. **原生網頁編輯器（原理圖）**：TypeScript 解析/寫出 S-expression，command 模式加復原堆疊；必須做「讀入再寫出」往返測試，並確認真正的 KiCad 能開啟輸出檔。鎖定單一 KiCad 版本（建議 KiCad 8 或 9）。
4. **PCB 基本編輯**：移動元件、手動走線、打孔；DRC 與鋪銅填充交給後端 `kicad-cli`，不自行重寫推擠式佈線。
- **驗收**：每個子步驟附測試檔案與往返測試結果。

## 5. 安全檢查清單（每個 Phase 都要對照）
- [ ] 所有檔案存取經過 VFS，無直接使用使用者路徑
- [ ] 所有 API 都經過驗證與權限檢查
- [ ] 上傳有大小與類型限制，檔名已清理
- [ ] gRPC socket 檔權限只有服務帳號可存取
- [ ] 終端機與系統管理功能僅限 admin
- [ ] 錯誤訊息不洩漏實體路徑
- [ ] 日誌不記錄密碼或 Session token

## 6. 起手指令（貼給 AI 的第一句話）

> 請閱讀 PLAN.md，從 Phase 0 開始。先列出將建立的檔案與目錄，建立完成後執行 `make test` 與 `make build-arm64`，把結果寫入 docs/PROGRESS.md，然後停下來等我確認再進入 Phase 1。
