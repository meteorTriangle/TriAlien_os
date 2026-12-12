# WebOS 開發總計畫 v2（Stage 1–3 合併版，給 AI 開發代理讀的規格書）

> 這份文件取代舊的 `PLAN.md`（Stage 1）與 `PLAN2.md`（Stage 2）。
> 標示 **【v2 新增】**、**【v2 變更】**、**【v2.1 變更】** 的項目是相對舊版的差異（v2.1：Office 改為前端原生，不再使用 OnlyOffice／Collabora）。
> 【v3 變更，2026-12-04】EDA 目標改為**完整 KiCad 10 功能，介面與快捷鍵和 KiCad 相同**；詳細規格與驗收在 `docs/KICAD10_PARITY.md`（快捷鍵對照 `docs/KICAD10_HOTKEYS.md`），Phase 12A、13B、13C、18A 為新增，Phase 13–18 重寫。
> **若你是已在開發中的 agent：先讀 `CHANGES.md`，依其中程序盤點與補修，再回到本文件繼續。**
> 新啟動的 agent：從「1. 給 AI 的工作規則」讀起，依序執行 Phase，一次只做一個。

## 1. 給 AI 的工作規則

1. 每個 Phase 開始前，先列出將建立／修改的檔案，再動手。
2. 每個 Phase 結束必須：程式可編譯、測試通過、更新 `docs/PROGRESS.md`（做了什麼、驗收結果、已知問題）。驗收是硬性門檻，未通過不得進入下一個 Phase。
3. 不要提前實作後面 Phase 的功能；不要加規格沒有的依賴。
4. 安全規則不可妥協：所有路徑操作必須經 VFS；任何檔案存取前必須做權限檢查；禁止把使用者提供的路徑直接丟給 `os.*`。
5. 規格不明確時，選最簡單且可逆的做法，寫入 `docs/DECISIONS.md`，不要停下來等待。
6. 每個公開函式要有測試；VFS、驗證、服務管理器必須有針對攻擊的測試。
7. 所有檔案格式讀寫都要有**往返測試**與**未知欄位保留**。
8. 重運算（解析、DRC、STEP 轉換、Gerber 渲染準備）放在瀏覽器 Web Worker／WASM，**不放在 RPi4 後端**。
9. 引入第三方套件前，把名稱、版本、授權寫入 `docs/LICENSES.md`；GPL／AGPL／商業授權需先取得使用者同意。
10. 【v2 新增】**每個新服務都必須附 `service.yaml`（見第 5 節），預設 `start_mode: on_demand`**，不得自行 `exec` 其他服務或自行管理子行程；啟停一律交給 service-manager。
11. 每個 App 都要支援：復原/重做、自動儲存（含衝突偵測）、快捷鍵、深淺色主題。
12. 每次修改告一段落（功能完成、測試通過並更新文件後）就必須執行 `git commit`。
13. 【使用者 2026-12-08 新增】每次告一段落（第 12 條的 commit 之後）就**重新佈署一次**：在 repo 根目錄執行 `docker compose up -d --build`，等 `docker compose ps` 顯示 gateway 為 `healthy`、manager 為 `Up` 再繼續下一段；佈署失敗要修好或回報，不得略過。重新建置很吃 CPU，不要和 KiCad 錄製容器（`rec-*`）同時進行。

## 2. 專案目標

自製類似 ArozOS 的網頁作業系統：瀏覽器中有桌面、視窗、檔案管理員與各式 App；後端以 Go 實作 Gateway + 微服務。
- Stage 1：作業系統核心（VFS、驗證、Gateway、服務管理、桌面、基礎 App）。
- Stage 2：【v3】**完整 KiCad 10 功能的原生 EDA**（專案管理器、原理圖、符號、封裝、PCB、佈線、模擬、3D、GerbView、製造輸出、匯入器、計算機等工具，介面與快捷鍵和 KiCad 10 相同，見 `docs/KICAD10_PARITY.md`）、Markdown／資料檢視、Office、圖形化 Git。
- Stage 3：3D CAD 建模（僅方向，見第 9 節）。

## 3. 環境與限制

- 主要部署：Raspberry Pi 4（4GB，64-bit Linux，arm64）；也需能在 x86_64 開發機執行。
- 後端：Go 1.22+，優先純 Go 依賴（`CGO_ENABLED=0` 可交叉編譯）；資料庫 SQLite（`modernc.org/sqlite`）。
- 前端：TypeScript + 原生 Web（Vite 建置，不用大型框架）。
- 常駐記憶體目標：Gateway + service-manager + 常駐核心服務合計 < 150 MB；on-demand 服務停止時不佔記憶體。
- 資料目錄不得假設在系統碟（可能是 USB SSD）。
- 【v2.2】**部署以 Docker Compose 為標準**（`compose.yaml`：`gateway` 與 `manager` 兩個容器共用一個映像與資料目錄；細節見 `docs/DEPLOY.md`）。原生二進位 + systemd 保留為替代方案，兩者用同一份程式與設定。

## 4. 架構

```
瀏覽器 ⇄ (HTTP / WebSocket) ⇄ Gateway ⇄ (gRPC / Unix socket) ⇄ 各服務
                                 │
                                 └─ (gRPC / Unix socket) ⇄ service-manager ─ 啟停 ─▶ 各服務
                                                            驅動：process / docker / remote / systemd
```

### 4.1 服務一覽
| 服務 | start_mode | 說明 |
|---|---|---|
| Gateway、service-manager | 系統基礎（永遠執行） | 不是被管理的服務 |
| fs-service | always | 虛擬檔案系統 |
| job-service | always | 背景任務佇列 |
| sys-service | on_demand | 系統監控 |
| term-service | on_demand | 終端機（pty） |
| eda-service | on_demand | 函式庫索引、easyeda-proxy、【v3】PCM 套件代理、kicad-cli 任務 |
| git-service | always（v2.2：自動同步排程器需要常駐） | Git 操作、憑證、repo 自動同步 |
| convert-service、freerouting | on_demand（選配，docker） | headless LibreOffice 轉檔（doc／ppt 轉新格式、匯出 PDF）、自動佈線 |

### 4.2 Gateway 職責
- 唯一對外入口；登入、Session、權限；把 `user_id`、`groups`、`request_id` 放進 gRPC metadata。
- 大檔上傳／下載由 Gateway 直接串流（支援 Range、分塊），**不經 gRPC 搬運檔案內容**。
- gRPC server-streaming 轉為 WebSocket 事件。
- 服務註冊與 `/api/registry`（供前端建立檔案關聯）。
- 【v2 新增】對 on-demand 服務：請求前向 service-manager `Ensure`，等待 ready；轉發服務狀態事件 `service.state`；前端 App 開關時代為 `Acquire`／`Release`。

### 4.3 VFS 規則
- 虛擬路徑 `<volume>:/<path>`，例如 `user:/Documents/a.txt`。
- 解析流程：正規化 → 拒絕 `..` 與實體絕對路徑 → 對應實體路徑 → `EvalSymlinks` 後驗證仍在 volume 根目錄內 → 權限檢查。
- 操作：stat、list、read（Range）、write（原子寫入）、mkdir、move、copy、delete（可選回收桶）、search。
- 檔案變動事件（create/modify/delete/move）送入事件匯流排。

### 4.4 協定分工
| 用途 | 協定 |
|---|---|
| 登入、檔案列表、metadata | REST |
| 大檔上傳下載、媒體串流 | HTTP（Range／分塊） |
| 任務進度、檔案變動、系統監控、服務狀態、終端機 | WebSocket |
| Gateway／service-manager ⇄ 各服務 | gRPC（Unix domain socket） |

### 4.5 專案結構
```
webos/
├─ proto/                  # .proto（buf 管理）
├─ cmd/
│  ├─ gateway/  service-manager/            # 【v2 新增】service-manager
│  ├─ fs-service/  job-service/  sys-service/  term-service/
│  └─ eda-service/  git-service/  convert-service/
├─ services/               # 【v2 新增】每個服務一個資料夾，內含 service.yaml
├─ internal/
│  ├─ auth/  vfs/  eventbus/  registry/  jobs/  common/
│  └─ svcmgr/              # 【v2 新增】狀態機、lease、驅動、預算
├─ packages/               # 前端共用：eda-core、gl2d、cmd、geom、worker
├─ apps/                   # 前端 App
├─ web/                    # 桌面殼層
├─ docs/                   # PROGRESS.md、DECISIONS.md、LICENSES.md、MIGRATION.md
└─ scripts/
```

## 5. 服務生命週期管理【v2 新增】

### 5.1 設計決策：Compose 負責「部署」，service-manager 負責「服務生命週期」【v2.2 修訂】
Compose 可以手動啟停（`profiles`、`docker compose up/stop <svc>`），但它**不提供**：閒置自動停止、App 開關連動、引用計數、全域記憶體預算、啟動中狀態回報。這些仍要自己寫一層程式，所以服務生命週期仍由 service-manager 管理；**Compose 只用來部署兩個核心行程**（Gateway 與 service-manager）——打包、重啟策略、資源上限、唯讀根檔案系統與無特權執行。

| 層次 | 做法 | 說明 |
|---|---|---|
| 部署（Gateway、service-manager） | **Docker Compose**（標準）；systemd（替代） | 一個映像、兩個容器，共用 `data/`（含 gRPC Unix socket `data/run/`）；以 `scripts/install.sh` 一鍵安裝 |
| 服務生命週期（fs／job／sys／term／eda…） | **自製 service-manager + 驅動介面** | 在 manager 容器內以 `process` 驅動啟停；閒置停止、App 連動、預算照舊 |
| 選配的重型第三方（Freerouting、LibreOffice） | `docker` 驅動 | 需要 service-manager 能存取 Docker Engine；Compose 部署預設**不**掛 `docker.sock`（等同主機 root），這類服務在 Compose 部署下需另行決定（見 `docs/DEPLOY.md` §7） |
| Kubernetes／k3s／Nomad | 排除 | RPi4 4GB 負擔過大 |

**取捨**：原先擔心的「Unix socket 與檔案權限（UID 對應）複雜度」以「兩個容器 bind-mount 同一個資料目錄、`user: ${WEBOS_UID}`」解決，已在 x86_64 實測；RPi4（arm64）尚未實測。kicad-cli 以 `RUNTIME_BASE=kicad/kicad:10.0.8` 的映像提供（約 3.5 GB），預設映像不含。

### 5.2 `service.yaml`
```yaml
id: eda-service
display_name: EDA 服務
runtime: process                 # process | docker | remote | systemd
exec: /opt/webos/bin/eda-service
socket: /run/webos/eda-service.sock
start_mode: on_demand            # always | on_demand | manual
idle_timeout: 10m
start_timeout: 20s
health: grpc                     # grpc.health.v1
memory_mb: 120                   # 預估，供預算檢查
memory_limit_mb: 256             # 硬上限
cpu_limit: 1.5
depends_on: [fs-service]
used_by_apps: [eda-pcb, eda-schematic, gerber-viewer]
restart: { policy: on_failure, max_retries: 5, backoff: "1s..60s" }
```
`docker` 驅動另需：`image`（固定 digest）、`network`（預設 none）、`mounts`（僅限宣告路徑）、`env`、`user`。`remote` 驅動只需 `url` 與健康檢查，不管生命週期。

### 5.3 生命週期規則
- 狀態：`stopped → starting → ready → idle → stopping → stopped`；失敗進 `failed`（指數退避重試，超過上限需人工處理）。
- **Lease（租約）**：前端開啟 App → Gateway `Acquire(service, lease_id, owner)`；關閉或心跳逾時 → `Release`。背景任務執行期間 job-service 持有 lease。
- 所有 lease 釋放後開始 `idle_timeout` 倒數；到期且無進行中工作才停止。服務內部的長連線（例如 pty session）也要算作使用中。
- `depends_on` 自動拉起，反向順序停止；啟動時偵測循環依賴。
- **記憶體預算**：全域 `memory_budget_mb`；啟動前檢查（預估值＋實測）；不足時依 LRU 先停閒置的 on-demand 服務；仍不足回 `RESOURCE_EXHAUSTED`，前端提示「記憶體不足，請關閉其他 App」。
- 使用者可在「服務管理員」App 看狀態／記憶體／CPU／日誌，手動啟停，並改 `start_mode`（`always` ↔ `on_demand` ↔ `manual`）。

### 5.4 安全
- Gateway **絕不直接存取 `docker.sock`**；只有 service-manager 能，且以最小權限使用者執行。
- service-manager API 只接受 Gateway（以 `SO_PEERCRED` 驗證）。
- manifest 只能來自受信目錄（root 擁有，**不可由 VFS 寫入**）；manifest 要求 privileged、掛載越界路徑、host network 一律拒絕。
- 容器：`no-new-privileges`、`cap-drop ALL`、可行時唯讀 rootfs、預設無網路、記憶體／CPU 上限。
- 原生服務：非 root 使用者、Linux 上優先以 systemd transient scope（`MemoryMax`）限制資源，否則退回 rlimit。

## 6. 技術決策與授權守則

1. **KiCad 原始碼為 GPL-3.0**：不複製其 C++ 程式碼；依公開檔案格式文件與實測行為重新實作。
2. **KiCad 官方函式庫**（CC-BY-SA 4.0，含設計使用例外）：若隨系統散佈需附授權與出處。不放進 repo 與映像；【2026-12-04 使用者決定】部署時由 `kicad-libs` 自動下載到資料目錄（部署者以 `WEBOS_KICAD_LIBS=none` 關閉，D12A-25）。
3. **EasyEDA／LCSC 資料與社群轉換工具**：只參考格式與座標對照，不複製程式碼（部分為 AGPL）；線上資料的使用條款需確認，後端做快取與限速。
4. **`kicad-cli` 只當對照基準（oracle）**：用於開發機／CI 的差分測試，非執行期必要依賴。
5. **鎖定一個 KiCad 檔案格式版本**（開發時最新穩定大版本），寫入 `DECISIONS.md`；讀舊版時升級，寫出用鎖定版本。
6. 【v3】**介面與快捷鍵照 KiCad 10，但不碰 GPL 素材**：選單樹、工具列順序、面板、對話框欄位、快捷鍵、操作行為依「實際操作 KiCad 10.0.8＋官方手冊」重新實作；KiCad 的圖示（GPLv3+）**不使用**，改為自繪相似圖示（使用者決定）；翻譯檔自建，用語比照 KiCad 官方繁中。細則見 `docs/KICAD10_PARITY.md` §0.1。
6. **渲染**：2D 大量圖元用 WebGL2；3D 用 three.js；STEP 用 OpenCascade WASM（懶載入）。
7. **前端不直連第三方服務**：一律經 Gateway 代理。
8. 【v2.1 變更】**Office 相容性目標**：不追求與 MS Office 完全一致；以「好用」與「相容主流辦公軟體（Google Docs／Sheets、LibreOffice／OpenOffice、MS Office 常見功能）」為目標，採前端原生編輯（見 Phase 20），不內建 OnlyOffice／Collabora 等重型 Office 伺服器。

## 7. Stage 1：作業系統核心

### Phase 0：專案骨架
- Go module、`buf`、Makefile（`make build`、`make test`、`make build-arm64`、`make proto`）。
- 設定載入（YAML／環境變數）、結構化日誌、`request_id` 中介層。
- 【v2 新增】建立 `services/` 目錄與 `service.yaml` JSON Schema（驗證工具先寫好，管理器在 Phase 3A 實作）。
- **驗收**：`make build-arm64` 成功；`make test` 通過；Gateway `/healthz` 回 200。

### Phase 1：VFS 核心
- `internal/vfs`：volume 設定、路徑解析、符號連結檢查、權限檢查、4.3 的全部操作；先不接網路。
- **驗收**：測試涵蓋 `../` 穿越、編碼穿越（`%2e%2e`）、符號連結逃逸、越權讀寫、並行寫同一檔、原子寫入失敗不留半成品。

### Phase 2：驗證與權限
- SQLite 使用者／群組；argon2id；Session（隨機 token、有效期、可撤銷）；登入失敗節流；volume 層級 read/write/admin。
- **驗收**：註冊／登入／登出／過期／撤銷通過；暴力登入被限速；無 Session 一律 401。

### Phase 3：事件匯流排與服務註冊
- `eventbus`（主題、緩衝、慢訂閱者丟棄策略）；`registry`（註冊、心跳、能力宣告）。
- **驗收**：模擬服務註冊／斷線偵測；慢訂閱者不阻塞發布者。

### Phase 3A：服務管理器（service-manager）【v2 新增】
- `cmd/service-manager` 與 `internal/svcmgr`：依第 5 節實作。
- gRPC API（`proto/servicemanager`）：`Ensure`、`Acquire`、`Release`、`Start`、`Stop`、`Restart`、`List`、`Get`、`Watch`（狀態串流）、`SetPolicy`。
- 驅動介面 `Driver{Start, Stop, Status, Logs, Stats}`：先做 `process`；`docker`（Engine API）、`remote`、`systemd` 隨後補上，但此 Phase 至少要有 `process` 與驅動介面的假實作測試。
- 狀態機、lease（含心跳逾時）、閒置倒數、依賴、重啟退避、記憶體預算、manifest 驗證與拒絕規則。
- Gateway 端 `ServiceClient` 包裝：`Ensure` → 等 ready → 呼叫；`RESOURCE_EXHAUSTED` 轉成友善錯誤；僅對冪等請求重試；所有 socket 路徑來自 manifest，不得寫死。
- **驗收**：單元測試（狀態機、lease、idle、預算、依賴循環）；整合測試用假 gRPC 服務驗證「啟動／閒置停止／kill -9 後偵測並重啟／依賴連動」；惡意 manifest（privileged、越界掛載、路徑逃逸）被拒；在 RPi4 上實測 on-demand 服務停止時無殘留行程，並記錄啟動時間。

### Phase 4：fs-service 與 Gateway 串接（gRPC）
- 在 `proto/` 定義 `FileService`（Stat/List/Mkdir/Move/Copy/Delete/Search，及變動事件 server-streaming `Watch`）。
- fs-service 包裝 VFS；Gateway 以 gRPC（Unix socket）呼叫。
- REST：`/api/fs/list|stat|mkdir|move|delete`；`/api/fs/upload|download`（Gateway 直接串流，支援 Range）。
- 【v2 變更】fs-service 附 `service.yaml`（`always`）；Gateway 透過 `ServiceClient` 呼叫。
- **驗收**：用 `curl` 完成登入 → 列表 → 上傳 → 下載（含 Range）→ 刪除；上傳 1GB 時 Gateway 記憶體不隨檔案大小成長。

### Phase 5：WebSocket 事件通道與 job-service
- Gateway `/ws`：驗證後訂閱有權限的事件；轉接 `Watch` 與任務進度。
- job-service：佇列（提交、進度、取消、結果）、併發上限、重啟後狀態可恢復。
- 【v2 變更】job-service 為 `always`；任務執行期間代為對相關服務持有 lease；WebSocket 新增 `service.state` 事件。
- **驗收**：一個視窗改檔案，另一個連線收到事件；長任務可回報進度並取消；任務執行中，其依賴的 on-demand 服務不會被閒置停止。

### Phase 6：sys-service 與 term-service
- sys-service：CPU、記憶體、磁碟、溫度（`/sys/class/thermal`）、網路，週期推送。
- term-service：pty，WebSocket 二進位傳輸，需 admin，閒置逾時自動關閉。
- 【v2 變更】兩者皆 `on_demand`；有開啟中的 pty session 時視為使用中，不得被閒置停止。
- **驗收**：即時看到系統數據；終端機可執行指令並處理視窗大小調整；關閉所有 session 並過 `idle_timeout` 後服務行程消失。

### Phase 7：前端桌面殼層
- 桌面、工作列、視窗管理（拖曳、縮放、最大化、最小化、焦點、Z-order）、右鍵選單、通知。
- App 以 iframe／模組載入，`postMessage` 溝通；殼層提供 JS SDK（檔案、事件、開啟檔案）；依 `/api/registry` 動態建立檔案關聯。
- 【v2 新增】App 啟動流程：開啟 → `Acquire` 其 `used_by` 服務 → 顯示「啟動中」畫面（依 `service.state` 事件）→ ready 後載入；關閉視窗 → `Release`；心跳維持 lease；服務啟動失敗或記憶體不足時顯示可理解的錯誤。
- **驗收**：登入後看到桌面；多視窗；重新整理後可還原視窗配置；開啟未啟動的 App 可看到啟動進度。

### Phase 8：基礎 App
- 檔案管理員、文字／程式碼編輯器、圖片／影片／音樂檢視（影片用 Range）、系統監控、終端機。
- 【v2 新增】**服務管理員 App**：列出服務、狀態、記憶體／CPU、日誌；手動啟停；切換 `start_mode`；顯示記憶體預算使用量。
- **驗收**：全程只用瀏覽器完成日常檔案管理與服務管理。

### Phase 9：強化與發布【v2.2：部署改以 Docker Compose；已完成，24 小時與 RPi4 實測待做】
- **部署**：`Dockerfile`（多階段、可選 `RUNTIME_BASE`）、`compose.yaml`（`gateway`、`manager`、選用 `caddy` profile）、`.env.example`、`scripts/install.sh`（一鍵安裝）；systemd unit 與 `scripts/install-service.sh` 保留為替代方案。
- **反向代理與 HTTPS**：內建 Caddy（自動憑證）、nginx／cloudflared 範例；Gateway 的可設定信任代理清單（`trust_proxy_cidrs`，支援 `X-Forwarded-For`）。見 `docs/DEPLOY.md`。
- **備份／還原**：`gateway backup`／`restore`（SQLite 一致快照、路徑安全檢查）與 `scripts/backup.sh`／`restore.sh`。
- **外掛服務**：範本與開發指南（`docs/SERVICES.md`、`docs/templates/service/`，含 `service.yaml` 範例）。
- **維運**：已結束任務的保留期限（`jobs.retention`，預設 30 天）；容器健康檢查（`gateway healthcheck`）。
- 【v2 新增】量測：所有 on-demand 服務停止時的總記憶體；依序開啟各 App 的記憶體曲線；預算保護是否生效（`scripts/measure-memory.sh`、`scripts/soak.sh`）。
- **驗收**：RPi4 4GB 連續運行 24 小時無記憶體洩漏；on-demand 服務停止時常駐總量 < 150 MB。（**狀態**：x86_64 上總量 122.8 MB、10 分鐘浸泡無增長；RPi4 與 24 小時尚未執行，見 PROGRESS。）

### Phase 10：KiCad 初步整合（縮減範圍）【v2 變更；已完成】
僅做：
1. **檢視**：整合 KiCanvas（MIT），雙擊 `.kicad_sch`／`.kicad_pcb` 開啟。
2. **匯出與檢查**：eda-service（`on_demand`）以背景任務呼叫 `kicad-cli`（Gerber、PDF、SVG、BOM、DRC、ERC），結果寫回使用者目錄，進度走 job-service。

原本的步驟 3、4（原生原理圖／PCB 編輯器）**併入 Stage 2 的 Phase 13–16**，此處不再實作。
- **驗收**：對範例專案完成檢視與全部匯出；服務在閒置後自動停止。
- 【v3】KiCanvas 檢視器在 Phase 12A 後降為 `preview` 角色；原生編輯器通過各自 Phase 的驗收後，`.kicad_sch`／`.kicad_pcb` 的預設開啟方式改為原生編輯器。`kicad-cli` 匯出保留，作為 Phase 18 原生輸出完成前的替代與之後的 oracle。

## 8. Stage 2：PCB 設計、檢視器、生產力工具

### Phase 11：共用基礎設施【已完成；FPS 目標待真實 GPU 驗證】
- App manifest v2：`fileHandlers[{ext, mime, role: open|edit|preview, priority}]`；檔案管理員「開啟方式」與預設 App。
- `packages/worker`：Worker 池（取消、進度、Transferable、錯誤隔離）。
- `packages/gl2d`：WebGL2 實例化繪圖（線、弧、多邊形、圓、SDF 文字）、視圖矩陣、R-tree（picking／框選）。
- `packages/cmd`：command／transaction／undo-redo、選取模型。
- `packages/geom`：Clipper2 WASM 封裝。
- 快捷鍵與設定系統；eda-service 骨架（SQLite FTS5），附 `service.yaml`。
- **驗收**：示範 App 繪製 10 萬線段，開發機 ≥ 60 fps、一般筆電 ≥ 30 fps；undo/redo 1000 步正確；Worker 任務可取消不洩漏。

### Phase 11A：PDF 檢視器【插入的小 Phase；已完成】
把 Phase 19「其他預覽」中的 PDF 提前做成獨立 App；KiCad 匯出的 PDF 與一般 PDF 都用它開啟。純前端，不需要後端服務（沒有 `service.yaml`）。
- **引擎**：pdf.js（Apache-2.0），解析與繪製在它自己的 Web Worker；worker 與 WASM 檔案由 Gateway 同源提供（符合 CSP，不用 `unsafe-eval`、不連第三方）。
- **檢視**：連續捲動、只繪製可見頁面（其餘延遲載入、離開視野的頁面釋放畫布以控制記憶體）、HiDPI 清晰度；縮放（符合寬度／符合頁面／百分比、Ctrl＋滾輪）、旋轉、頁碼跳轉與頁數、鍵盤快捷鍵。
- **內容**：文字層（選取與複製）、全文搜尋（上一個／下一個、顯示命中數）、大綱（書籤）與縮圖側欄、超連結（內部跳頁；外部連結需確認並以 `noopener` 開新分頁）。
- **載入**：以 HTTP Range 串流（大檔不整個讀入記憶體）、密碼保護的 PDF（提示輸入）、損毀或不支援的檔案顯示可理解的錯誤；不執行 PDF 內的 JavaScript。
- **整合**：`.pdf` 的 `fileHandlers`（`application/pdf`，preview）；檔案管理員雙擊開啟；KiCad 檢視器的匯出結果可直接用 PDF 檢視器開啟；下載（列印留待日後：App 在 iframe 內，`window.print()` 印不到 PDF 本身）。
- **驗收**：開啟多頁 PDF（含 KiCad 匯出的 PDF）可捲動、縮放、搜尋、選取文字；100 頁以上的 PDF 記憶體不隨頁數線性成長（離開視野的頁面會釋放）；密碼 PDF 與壞檔的處理正確；在瀏覽器實測通過，無 CSP 違規。

### Phase 12：eda-core（格式與資料模型）【已完成；PCB 飛線在 10/12 塊板與 kicad-cli 完全一致】
- 純 TS，無 DOM 依賴。S-expression parser 保留順序與未知欄位。
- 讀寫：`.kicad_sch`、`.kicad_sym`、`.kicad_mod`、`.kicad_pcb`、`.kicad_pro`、`sym-lib-table`、`fp-lib-table`、網表；序列化貼近 KiCad 以利 git diff。
- 連通性引擎（原理圖 net；PCB 銅箔連通）。
- **驗收**：官方符號庫、封裝庫與 demo 專案往返無差異（正規化後）；輸出檔經 `kicad-cli` 開啟並成功匯出；解析 10 MB `.kicad_pcb` < 2 秒（Worker）。

### 【v3】EDA Phase 的共同規則（Phase 12A–18A）
- 詳細功能清單、介面與快捷鍵規格、驗收細則：`docs/KICAD10_PARITY.md`（下稱 PARITY）。各 Phase 只寫範圍摘要與 Phase 特有的驗收。
- **執行順序（使用者 2026-12-04 決定）**：12A → 13B → 14 → 15 → 16 → 18 → 17 → 13C → 18A。19、20 與 EDA 無依賴，順序不變（在 EDA 之後）。
- 每個 EDA Phase 的驗收都**加上** PARITY §5 的五項共同條件（功能狀態表、選單／工具列／快捷鍵 100% 比對、與 KiCad 10.0.8 並排截圖交使用者確認、檔案往返、`kicad-cli` 差分）。
- 原規格中仍適用的驗收條件全部保留（以下標「原」）。

### Phase 12A：KiCad 介面框架與專案管理器【v3 新增；進行中：下方驗收條件 2026-12-04 已通過，範圍內未做的項目見 `docs/KICAD10_STATUS.md` §1.1–1.4】
- **先做**：在 KiCad 10.0.8 實際操作，記錄各工具的選單樹、工具列、面板、主要右鍵選單與對話框到 `web/packages/kicad-ui/kicad10/`；建立 `docs/KICAD10_STATUS.md`（PARITY §5）。
- 新套件 `packages/kicad-ui`（名稱可調整，記入 DECISIONS）：KiCad 式視窗版面（選單列、三條工具列、可停靠面板、訊息面板、狀態列）、動作系統與互動工具框架、可自訂工具列、屬性面板與選取過濾器的共用元件、對話框框架（含對話框內復原）、VFS 檔案對話框。
- 快捷鍵：擴充 `@webos/settings` 的 `Shortcuts`（範圍、雙鍵、KiCad 動作名稱）；`KICAD10_HOTKEYS.md` 全部預設鍵；`user.hotkeys` 匯入匯出；瀏覽器保留鍵處理（全螢幕 Keyboard Lock＋替代鍵，殼層讓位）。PARITY §3。
- 共用操作：滑鼠與觸控板設定、格點／快速格點／格點覆寫、單位、相對座標、選取（框選、套索、釐清選單）、點編輯器、測量、尋找／搜尋面板、色彩主題（KiCad JSON 匯入匯出）、偏好設定頁（共用部分）、函式庫表管理、自繪圖示集（16／24 px、深淺色）、繁中／英文介面。
- 專案管理器 App（取代 `apps/kicad` 的入口）：專案樹、範本、封存、啟動各工具、cross-probing 通道（`BroadcastChannel`）。
- **把現有的 `apps/schematic`、`apps/symbol-editor` 遷移到框架上**（不重寫模型層 `sch-tools`／`sym-editor`）。
- **驗收**：PARITY §3.4 全部通過；原理圖與符號編輯器的選單樹、工具列與 `web/packages/kicad-ui/kicad10/` 一致（尚未實作的項目為停用狀態）；Chromium 與 Firefox 實測快捷鍵；專案管理器開啟 KiCad demo 專案並啟動各工具。

### Phase 13：符號編輯器與原理圖補完【v1 範圍已完成；原理圖 UI 未經瀏覽器實測】
- 已完成的內容與驗收見 `docs/PROGRESS.md`，不重做。KiCad 10 對齊的補完移到 Phase 13B。

### Phase 13B：原理圖與符號編輯器對齊 KiCad 10【v3 新增】
- 範圍：PARITY §4.2、§4.4；先補 Phase 13 的已知缺口（瀏覽器實測、`pin_to_pin` 型別一致率、bus 類規則、`lib_symbol_mismatch`、SVG／PDF 文字、頂點拖曳、`transformAngle`、bus entry）。
- KiCad 10 新功能：變體、跳線、群組、交叉跳線顯示、拖曳即時 junction 與短路警告、本地電源符號、多 body style、腳位表 CSV、設計區塊、pin／gate swap、拖放圖片。
- **驗收**：原（100+ pin MCU 符號真 KiCad 開啟正確；10 個範例專案 ERC 與 `kicad-cli sch erc` 一致）＋ ERC 全部規則類型的違規**數量與位置**與 kicad-cli 一致（差異逐條說明）；網表全部格式與 kicad-cli 輸出正規化後相同；含變體與跳線的測試專案往返 KiCad 10.0.8 無損。

### Phase 13C：SPICE 模擬器【v3 新增】
- 範圍：PARITY §4.3（ngspice WASM 於 Worker；授權與 WASM 體積先評估並記錄）。
- **驗收**：KiCad demo 的模擬範例與 KiCad 10.0.8 結果誤差 < 0.1%；長時間暫態分析可取消、UI 不凍結。

### Phase 14：封裝編輯器與 3D 模型管理／預覽【進行中：3D 引擎 `@webos/model3d` 已完成；封裝編輯器與模型管理未開始】
- 範圍：原規格（焊盤、陣列、圖形、courtyard 自動產生、封裝精靈 R/C 0402–2512／SOIC／QFP／QFN／BGA／DIP／排針與 IPC-7351 容差、STEP／WRL 模型管理與快取、3D 預覽）＋ PARITY §4.5（padstack、自訂焊盤、net tie、內層物件、跳線焊盤組、封裝檢查器、封裝選擇器）。
- **驗收**：原（QFN-48 指定 STEP 後與真 KiCad 3D 位置一致；100 MB STEP 轉換 UI 不凍結；快取命中 < 1 秒）＋ 官方封裝庫全部在本編輯器開啟、存檔與原檔 token 樹相同；精靈產生的封裝與 KiCad 官方同尺寸封裝的焊盤幾何一致。

### Phase 15：PCB 編輯器核心
- 範圍：PARITY §4.6（電路板設定全部分頁含調校設定檔與圖形化規則編輯器、放置與排列、PCB 設計區塊、多通道、繪圖含條碼與網紋填充、覆銅與覆銅管理器、DRC 全部檢查與建議修正、網路檢查器、外觀面板、teardrop）；手動佈線的基本功能（單線、過孔、即時飛線）在本 Phase，進階路由在 Phase 16。
- WebGL2 渲染沿用 `@webos/gl2d`；DRC 在 Worker 且增量。（15-B 改用 Canvas 2D 分批繪製，原因與量測見 DECISIONS D15-4。）
- **驗收**：原（2 層、200 元件、1000 pad 測試板「載入→編輯→存檔」真 KiCad 開啟正確；平移縮放 ≥ 30 fps）＋ DRC 在 KiCad demo 全部電路板上與 `kicad-cli pcb drc` 的違規類型、數量、位置一致（差異逐條說明）；覆銅填充結果與 KiCad 10.0.8 的填充多邊形面積誤差 < 0.1%。

### Phase 16：PCB 進階佈線與調校【進行中：16-0、16-A、16-B、16-C、16-D、16-E、16-F、16-G、16-H、16-I、16-J、16-K、16-L、16-M 完成】
- 範圍：PARITY §4.7（高亮衝突／繞行／推擠、差分對、轉角模式、弧形走線、全部過孔類型與換層、拖曳、長度與偏移調校、**時域調校**、調校設定檔、最多 32 層）。
- 【使用者 2026-12-10】**Freerouting 先移除**：不移植它的原始碼（GPL-3.0，翻譯成 TS／Go 仍是衍生作品，也違反「只看輸出、重寫」的做法），也不做 docker 服務；之後要不要做自動佈線另外決定。Specctra DSN 匯出屬 Phase 18（PARITY §4.9）、SES 匯入屬 Phase 17（§4.11），不受影響；KiCad 自己的 Attempt Finish（F／Shift+F）在 16-F 用我們自己的繞行佈線器做。
- **驗收**：原（密集走線、BGA 逃逸、差分對三案例 DRC clean；互動路由單次 < 50 ms）＋ 調校後的長度／延遲與 KiCad 10.0.8 對同一走線的計算值一致（誤差 < 0.01 mm／0.1 ps）。
- **分批方式**【使用者 2026-12-10】：每批約 10 分鐘，分四種：
  - **錄**：寫錄製腳本，在 KiCad 10.0.8 錄 3–5 個實驗（約 8–10 分鐘；錄製時不 build、不跑測試，可以先寫下一批的程式）。
  - **做**：實作加單元測試。
  - **驗**：build 後在瀏覽器照錄製的操作做一遍，和 KiCad 的存檔與截圖比對。
  - **收**：文件、完整測試（vitest、tsc）、commit、重新佈署（第 12、13 條），每個段落一次。
  - 每批結束回報一行進度；一批超過 15 分鐘就拆開並回報。
  - 比對標準：結果固定的功能，存檔要和 KiCad 相同；繞行與推擠的路徑比對錄到的案例，其他情況要 DRC clean，差異寫進 DECISIONS（不讀 KiCad 原始碼，這兩段的推定會比較多）。
- **段落與批次**（約 99 批、16.5 小時；16-B、16-I 的估計最不可靠）：

| 段落 | 內容 | 批次 | 累計時數 |
|---|---|---|---|
| 16-0 | 準備：測試板、共用的重播工具 | 3 | 0.5 |
| 16-A | 碰撞模型與 Highlight collisions | 5 | 1.3 |
| 16-B | Walkaround（KiCad 的預設模式） | 8 | 2.7 |
| 16-C | 轉角模式與弧形走線 | 5 | 3.5 |
| 16-D | 線寬、過孔尺寸、佈線中的右鍵選單 | 5 | 4.3 |
| 16-E | 過孔種類、換層、層對、多層板 | 8 | 5.7 |
| 16-F | 從選取開始佈線、從另一端、嘗試完成 | 6 | 6.7 |
| 16-G | 選取連線、取消佈線、刪除整條、清理走線 | 8 | 8.0 |
| 16-H | 拖曳（D 45°、G 自由角度） | 7 | 9.2 |
| 16-I | 推擠（Shove），風險最高 | 10 | 10.8 |
| 16-J | 差分對 | 8 | 12.2 |
| 16-K | 單線長度調校 | 9 | 13.7 |
| 16-L | 差分對長度與偏移調校 | 5 | 14.5 |
| 16-M | 時域調校與調校設定檔（v10） | 6 | 15.5 |
| 16-N | Phase 16 驗收 | 6 | 16.5 |

- **16-0 準備**（和 16-A 一起收尾）
  - 0-1 做｜測試板產生器：4 層板（內層、盲埋孔與微孔）、差分對網路、密集焊盤列；錄製腳本能擷取右鍵選單與對話框。
  - 0-2 做｜把 15-I 的「游標軌跡重播 → 存檔比對」抽成共用工具，之後每段的 oracle 測試都用它。
  - 0-3 錄｜補錄 15-I 剩下的差異：線頭中心線、佈線中格點變暗、靠近其他網路類別時的 Min Clearance。
- **16-A 碰撞模型與 Highlight collisions**
  - A1 錄｜穿過別的網路的焊盤與走線、碰撞的標示顏色、Allow DRC violations、Free angle mode。
  - A2 做｜障礙物模型：走線、焊盤、過孔、覆銅、板框、禁止區的外形加上間距（網路類別、局部間距），空間索引。
  - A3 做｜線頭碰撞檢查、Highlight 模式的標示與「不能放」、Min Clearance 跟著附近物件；補 0-3 的畫面差異。
  - A4 驗｜A5 收
- **16-B Walkaround**
  - B1 錄｜繞過單一焊盤、一排焊盤（15-I 的 x2t）、別的走線、過孔。
  - B2 錄｜繞不過去的死路、游標拉回、兩側距離差不多時選哪邊、靠近板框。
  - B3 做｜繞行演算法第一版：沿障礙物外框找路徑，取較短的一側。
  - B4 做｜接到佈線工具：線頭即時繞行、點擊固定；量每一步的耗時。
  - B5 做｜照 B1 的錄製調整，用重播工具比對。
  - B6 做｜照 B2 的錄製調整，Optimize pad connections。
  - B7 驗｜B8 收
- **16-C 轉角模式與弧形走線**
  - C1 錄｜Ctrl+W、Ctrl+Alt+W、Ctrl+Shift+W、Alt+W、Ctrl+/，存檔的 `(arc …)`，訊息面板的 Corner Style。
  - C2 做｜90° 與 Free angle 的線頭、Corner Style 的文字。
  - C3 做｜弧 45／弧 90 的線頭與存檔（半徑規則照錄製）。
  - C4 驗｜C5 收
- **16-D 線寬、過孔尺寸、佈線中的右鍵選單**
  - D1 錄｜W／Shift+W、'／\、Q（Custom Track/Via Size 對話框）、佈線中按右鍵的選單、工具列下拉的同步。
  - D2 做｜循環切換預定義尺寸、Q 對話框。
  - D3 做｜佈線中的右鍵選單。
  - D4 驗｜D5 收
- **16-E 過孔種類、換層、層對、多層板**
  - E1 錄｜4 層板：Alt+Shift+V 盲埋孔、Ctrl+V 微孔、存檔格式、哪些層可以放。
  - E2 錄｜<／Alt+< 選層打孔對話框、+／− 換層、Set Layer Pair 對話框、Shift+V。
  - E3 做｜盲埋孔與微孔的放置、存檔、合法層判斷。
  - E4 做｜選層打孔對話框、+／− 換層。
  - E5 做｜Set Layer Pair 對話框與 Shift+V。
  - E6 做｜6 層以上：內層佈線、PgUp／PgDn 的層順序、過孔跨層。
  - E7 驗｜E8 收
- **16-F 從選取開始佈線、從另一端、嘗試完成**
  - F1 錄｜Shift+X（焊盤、封裝、飛線）、Shift+E、Ctrl+E、F、Shift+F。
  - F2 做｜Route Selected、Route Selected From Other End。
  - F3 做｜Ctrl+E 從走線端點繼續、F 嘗試完成（用繞行接到目標）。
  - F4 做｜Shift+F：選取的飛線逐條嘗試完成。
  - F5 驗｜F6 收
- **16-G 選取連線、取消佈線、刪除整條、清理走線**
  - G1 錄｜U 選取／擴大連線、Back 取消一段、Unroute Selected、Shift+Del 刪整條、Break Track。
  - G2 錄｜Tools › Cleanup Tracks & Vias 對話框：選項、結果清單、存檔。
  - G3 做｜U。
  - G4 做｜Unroute Segment／Selected、Shift+Del、Break Track。
  - G5 做｜清理的演算法：合併共線段、懸空線、多餘的過孔、焊盤內的線等。
  - G6 做｜Cleanup 對話框與結果清單。
  - G7 驗｜G8 收
- **16-H 拖曳**
  - H1 錄｜D 拖曳一段、轉角、過孔，G 自由角度，在障礙物旁邊拖。
  - H2 錄｜Smooth dragged segments、Optimize entire track being dragged 開與關的差別。
  - H3 做｜45° 拖曳一段（相鄰段跟著調整）、拖曳轉角。
  - H4 做｜拖曳過孔、G 自由角度。
  - H5 做｜拖曳時繞行、平滑選項。
  - H6 驗｜H7 收
- **16-I 推擠（Shove）**
  - I1 錄｜推一條平行線、連續推多條、推過孔、推到焊盤停住、關掉 Shove vias。
  - I2 錄｜游標拉回時回彈、Jump over obstacles、拖曳時推擠。
  - I3 做｜推擠第一版：推開一條走線。
  - I4 做｜連鎖推擠與深度上限。
  - I5 做｜推過孔、碰到焊盤等固定物件時停住。
  - I6 做｜回彈、跳過障礙、拖曳時推擠。
  - I7 做｜照錄製調整（一）。
  - I8 做｜照錄製調整（二）、效能。
  - I9 驗｜I10 收
- **16-J 差分對**
  - J1 錄｜按 6 從一對焊盤開始、線寬與間距來自網路類別、點擊、完成、V 放過孔對、訊息面板。
  - J2 錄｜差分對繞行、弧形轉角、在目標焊盤收尾、Differential Pair Dimensions 對話框。
  - J3 做｜網路配對規則（_P／_N、+／−）、起點、兩條線的偏移幾何。
  - J4 做｜接到工具：點擊、完成、過孔對、訊息面板。
  - J5 做｜差分對的繞行與推擠。
  - J6 做｜尺寸對話框、轉角模式。
  - J7 驗｜J8 收
- **16-K 單線長度調校**
  - K1 錄｜按 7 拉出蛇形（振幅、間距、轉角）、1–4 調整、Ctrl+L Length Tuning Settings、狀態顯示、存檔的 tuning pattern。
  - K2 錄｜選取與編輯既有的蛇形、Update All Tuning Patterns、刪除。
  - K3 做｜長度計算對照 KiCad，誤差 < 0.01 mm（沿用網路檢查器已和 KiCad 相同的長度）。
  - K4 做｜蛇形的幾何（照錄製）。
  - K5 做｜工具互動：拉出蛇形、1–4、目標長度的提示。
  - K6 做｜tuning pattern 的讀寫、選取、編輯、Update All。
  - K7 做｜Length Tuning Settings 對話框。
  - K8 驗｜K9 收
- **16-L 差分對長度與偏移調校**
  - L1 錄｜按 8 調差分對長度、按 9 調偏移。
  - L2 做｜差分對長度。
  - L3 做｜偏移。
  - L4 驗｜L5 收
- **16-M 時域調校與調校設定檔（v10）**
  - M1 錄｜調校設定檔指定給網路類別、以延遲為目標調校、ps 的顯示、網路檢查器的延遲欄。
  - M2 做｜延遲計算（照疊層與調校設定檔），誤差 < 0.1 ps。
  - M3 做｜調校工具以延遲為目標。
  - M4 做｜DRC 的延遲規則用同一套計算。
  - M5 驗｜M6 收
- **16-N Phase 16 驗收**
  - N1 做｜挑三個案例：密集走線、BGA 逃逸（jetson-agx-thor-baseboard 或 cm5_minima）、差分對。
  - N2 驗｜在瀏覽器實際佈三個案例，DRC 要 clean。
  - N3 做｜修 N2 找到的問題。
  - N4 做｜效能：每步 < 50 ms（量測、空間索引，必要時移到 Web Worker）。
  - N5 驗｜長度、延遲和 KiCad 對同一走線的計算比對。
  - N6 收｜Phase 16 驗收報告，更新 PROGRESS 與 KICAD10_STATUS。

### Phase 17：匯入器（EasyEDA 與 KiCad 10 全部匯入格式）
- 範圍：原 EasyEDA 規格全部保留（Std／Pro／LCSC 元件、`Reader → EdaIR → Writer`、映射、匯入報告、eda-service 的 easyeda-proxy）＋ PARITY §4.11（Altium、CADSTAR、EAGLE、Fabmaster、Allegro、PADS、gEDA／Lepton、LTspice、舊版 KiCad、Specctra SES、網表、DXF／SVG）。
- **驗收**：原（10 個 EasyEDA Std 專案與 20 顆 LCSC 元件；pad 數一致、座標誤差 < 0.01 mm；報告完整）＋ 其他每種格式至少 3 個真實檔案，與 KiCad 10.0.8 匯入同一檔案的結果比對（PARITY §4.11）。

### Phase 18：製造輸出、Jobsets、GerbView、3D 檢視器
- 範圍：PARITY §4.8（3D 檢視器含光線追蹤模式）、§4.9（全部繪圖與製造輸出、3D PDF、Jobsets）、§4.10（原 Gerber Viewer 規格＋ GerbView 功能）；JLCPCB／PCBWay profile 保留。
- **驗收**：原（10 組真實 Gerber 渲染與參考 viewer 比對差異在閾值內；原生輸出經兩個以上獨立 viewer 開啟無誤並與 `kicad-cli` 差分比對）＋ 全部輸出格式與 `kicad-cli` 10.0.8 差分比對通過；同一份 `.kicad_jobset` 在本系統與 `kicad-cli jobset run` 的產出一致。

### Phase 18A：其他 KiCad 工具【v3 新增】
- 範圍：PARITY §4.12：PCB 計算機、圖片轉換器（不得用 GPL 的 potrace）、圖框編輯器、外掛與內容管理器（經 eda-service 代理）、IPC API＋Pyodide 腳本（先評估可行性與授權）。
- **驗收**：PCB 計算機各分頁對同一組輸入與 KiCad 10.0.8 結果一致；圖片轉換器輸出可被 KiCad 開啟；`.kicad_wks` 往返無損；PCM 安裝的函式庫與色彩主題立即可用；完成 PARITY §5 的整體完成條件（`KICAD10_STATUS.md` 沒有 ❌、demo 專案端到端流程）。

### Phase 19：Markdown 與結構化資料檢視／編輯
- CodeMirror 6 核心。
- **Markdown**：分割即時預覽；GFM、表格、任務清單、KaTeX、Mermaid、程式碼高亮、footnote、frontmatter；大綱；貼上圖片存入 VFS；相對連結；匯出 HTML／PDF。預覽一律 sanitize（DOMPurify）並在 sandbox iframe 渲染，禁止腳本與預設載入外部資源。
- **結構化資料**：JSON／JSON5／JSONC、YAML、TOML、XML、CSV／TSV、INI／.env、SQLite（唯讀＋簡單查詢）；視圖：樹狀、表格、節點圖、原始碼；格式化、JSON Schema 驗證、JSONPath、互轉、結構化 diff、大檔虛擬捲動。
- **其他預覽**：圖片（EXIF）、SVG、PDF（已於 Phase 11A 完成）、音視訊、壓縮檔列表、十六進位、`.ipynb` 唯讀。
- **驗收**：50 MB JSON 開啟並可展開／搜尋不凍結；含惡意腳本與 `javascript:` 的 Markdown 不會執行；互轉往返資料等價。

### Phase 20：Office（xlsx / docx / pptx）【v2.1 變更】
**目標**：好用，並相容主流辦公軟體（Google Docs／Sheets、LibreOffice／OpenOffice、MS Office 的常見功能）。**不追求與 MS Office 版面完全一致。** 全部在瀏覽器內執行，**不需要任何後端 Office 服務**，RPi4 零額外負擔。

1. **技術評估（先做）**：評估 Univer（Apache-2.0）等開源核心能否同時涵蓋 Sheets／Docs／Slides；不足處搭配 SheetJS（xlsx／xls／ods 讀寫）與 docx 讀寫函式庫。結果與授權寫入 `DECISIONS.md`、`LICENSES.md`。**不要引入 OnlyOffice、Collabora 或其他需要後端 Office 伺服器的方案。**
2. **格式**：
   - Sheets：xlsx、csv／tsv、ods 讀寫；xls 讀取（另存為 xlsx）。
   - Docs：docx、odt 讀寫；Markdown 可匯入為文件。
   - Slides：pptx、odp 基本讀寫（文字、圖片、形狀、版面、備忘稿）。
   - 舊格式 doc／ppt：預設提示轉成新格式；選配 `convert-service`（headless LibreOffice，docker 驅動、on_demand）協助轉檔與匯出 PDF。
3. **Sheets 功能**：多工作表、常用公式（涵蓋 Excel／Google Sheets／LibreOffice 共通的常用函數，至少 200 個）、儲存格格式、合併儲存格、凍結窗格、篩選排序、條件格式、資料驗證、圖表（長條、折線、圓餅、散佈）、註解、查找取代；10 萬列虛擬捲動。
4. **Docs 功能**：段落與樣式、標題、清單、表格、圖片、頁首頁尾、分頁、連結、書籤、註解、目錄；列印預覽；PDF 匯出。
5. **Slides 功能**：版面、文字方塊、圖片、基本形狀、備忘稿、簡報播放模式。
6. **相容性原則**：以 ODF 與 OOXML 的共同子集為優先；檔案中不認識的 part／元素在往返時**原樣保留**；匯入時若有無法編輯的內容（巨集、SmartArt、複雜圖表等），顯示「相容性提示」清單並在保存前提醒；`.xlsm` 的巨集只保留、不執行。
7. **好用性**：自動儲存＋ETag 衝突偵測、VFS 版本快照、與 Excel／Word／Google Sheets 剪貼簿互通（HTML clipboard）、快捷鍵貼近常見辦公軟體習慣、中文輸入法（IME）正確、搜尋取代、範本、檔案管理員縮圖與快速檢視。
8. **字型**：預設含 Noto CJK 等可散佈字型；可自訂字型目錄；MS 字型因授權不隨系統散佈。
- **驗收**：測試集 30 份 xlsx、30 份 docx、10 份 pptx（分別由 Google 文件／試算表、LibreOffice、MS Office 產生）；「開啟→修改→存檔→用 LibreOffice 與 MS Office 開啟」全數無損壞；常用函數計算結果與 LibreOffice 一致；10 萬列 xlsx 開啟 < 5 秒且捲動流暢；IME 輸入測試通過；保真度與相容性提示統計記入 `PROGRESS.md`。

### Phase 21：圖形化 Git【v2.2：已完成；含「指定 repo 自動同步」與「檢視指定 commit／tag」；私有 repo 實測與 RPi4 待做】
- 【v2.2 新增需求】**指定 repo 的自動同步**：使用者登錄遠端 repo（mirror／track），遠端有新 commit 就自動同步（輪詢 `ls-remote` ＋ webhook，永不破壞性）；可**指定檢視任一 commit 或 tag** 的目錄樹、檔案與差異而不需 checkout。因為自動同步需要常駐排程器，git-service 改為 `always`（記憶體 ≈ 17 MB）。API 合約見 `docs/GIT_API.md`。
- **git-service（Go）**：呼叫系統 `git`（不經 shell，參數陣列）；工作目錄經 VFS 解析並驗證權限；`always`（見上，原為 on_demand）。
  - **安全硬化**：停用 hooks（`core.hooksPath=/dev/null`）、`core.fsmonitor=false`、`protocol.ext.allow=never`、忽略 repo 內的 `core.sshCommand`／credential helper、`GIT_TERMINAL_PROMPT=0`、逾時與輸出大小限制、`safe.directory` 明確管理。憑證加密儲存且不寫入日誌。
- **功能**：狀態、stage／unstage（hunk 與行級）、commit／amend、branch／tag、checkout、merge／rebase、stash、cherry-pick、revert、reset、remote（clone／fetch／pull／push，進度走 job-service）、submodule（以唯讀為主）、`.gitignore` 編輯。
- **視覺化**：commit graph（lane 分配、虛擬捲動）、side-by-side／inline diff、三方合併衝突解決器、blame、檔案歷史、搜尋（訊息／作者／pickaxe）。
- **EDA 整合（加分）**：`.kicad_sch`／`.kicad_pcb` 視覺化差異。
- **驗收**：1 萬 commit repo 開啟 commit graph < 2 秒且流暢捲動；對 GitHub（SSH 與 HTTPS token）與本機 bare repo 完成 clone／pull／push；**含惡意 hook 與惡意 config 的 repo 不得執行任何程式碼**。

## 9. Stage 3 概要：3D CAD 建模（Stage 2 完成前不要開始）

- **Phase 22 CAD 核心**：OpenCascade WASM 於 Worker 載入；專案格式 `.webcad`（JSON 特徵樹＋STEP 快取）；視圖、選取、量測。
- **Phase 23 草圖與約束**：2D 草圖平面；幾何與尺寸約束求解器（評估 planegcs 或自寫 Levenberg–Marquardt）。
- **Phase 24 特徵建模**：extrude、revolve、cut、hole、fillet、chamfer、shell、mirror、pattern、sweep、loft；歷史式參數化特徵樹、參數表與公式；**拓撲命名問題**策略在此階段決定。
- **Phase 25 組合件**：零件參考、mates、干涉檢查、爆炸圖。
- **Phase 26 匯入匯出與工程圖**：STEP／IGES／STL／3MF／OBJ／DXF／SVG；2D 工程圖。
- **Phase 27 EDA↔CAD 整合**：板外框雙向（DXF／STEP）、以 PCB 3D 設計外殼、螺絲孔位同步、元件高度干涉。
- **Phase 28 製造導向**：3D 列印準備（STL／3MF、壁厚與懸垂分析）、雷射切割／CNC 的 2D 展開輸出、參數化零件產生器（齒輪、螺絲、軸承、型材）。
- 主要風險：拓撲命名、大型組合件效能、OCCT WASM 體積（懶載入＋快取）。

## 10. 安全檢查清單（每個 Phase 對照）
- [ ] 所有檔案存取經過 VFS，無直接使用使用者路徑
- [ ] 所有 API 都經過驗證與權限檢查
- [ ] 上傳有大小與類型限制，檔名已清理
- [ ] gRPC socket 檔權限只有服務帳號可存取
- [ ] 終端機與系統管理功能僅限 admin
- [ ] 錯誤訊息不洩漏實體路徑；日誌不記錄密碼或 token
- [ ] 【v2】Gateway 不接觸 `docker.sock`；manifest 目錄不可由 VFS 寫入
- [ ] 【v2】容器：無特權、`cap-drop ALL`、預設無網路、資源上限（Compose 部署的 gateway／manager 已符合：非 root、唯讀根檔案系統、`no-new-privileges`、記憶體上限）
- [ ] 【v2】Office／Markdown 等預覽內容在 sandbox 中渲染

## 11. 測試與效能預算

| 項目 | 預算 |
|---|---|
| PCB 平移縮放（1000 pad） | 開發機 ≥ 60 fps，一般筆電 ≥ 30 fps |
| 解析 10 MB `.kicad_pcb` | < 2 秒（Worker） |
| DRC 增量更新（單一走線變動） | < 200 ms |
| 【v3】EDA 按鍵或點擊到畫面更新 | < 50 ms（開發機） |
| 【v3】開啟 KiCad demo 專案（原理圖＋PCB，最大者） | < 5 秒可操作（開發機） |
| STEP 轉 GLB（100 MB） | UI 不凍結，快取命中 < 1 秒 |
| 50 MB JSON 開啟 | 不凍結，可搜尋 |
| 後端常駐（所有 on-demand 服務停止） | < 150 MB |
| 後端合計（核心與 Stage 2 服務同時啟動，不含選配的 Freerouting／轉檔容器） | < 300 MB |

- 差分測試（開發機／CI）：同一輸入交給本系統與 `kicad-cli`，比對 DRC／ERC／Gerber／BOM。
- 所有解析器做模糊測試（fuzz）。
- 【v2】服務管理壓力測試：反覆開關 App 1000 次，無殭屍行程、無 lease 洩漏、無記憶體成長。

## 12. 起手指令

**新啟動的 agent**：
> 請閱讀 PLAN.md，從 Phase 0 開始。先列出將建立的檔案與目錄，完成後執行 `make test` 與 `make build-arm64`，把結果寫入 docs/PROGRESS.md，然後停下來等我確認再進入下一個 Phase。

**已在開發中的 agent**：
> 請先閱讀 CHANGES.md，再閱讀新版 PLAN.md。依 CHANGES.md 的程序盤點目前進度、寫出 docs/MIGRATION.md、完成補修項目，然後從新版計畫中下一個未完成的 Phase 繼續。補修完成前不要開始新 Phase。
