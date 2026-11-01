# 外掛服務開發指南

WebOS 的後端是一組各自獨立的服務，由 service-manager 依 `services/<id>/service.yaml` 啟停。本文說明如何新增一個服務。範本：[`templates/service/`](./templates/service/)（`service.yaml` + `main.go`，已驗證可建置並被 service-manager 啟動到 `ready`）。

## 1. 最短路徑（Go 服務，process 驅動）

1. 複製範本：
   ```bash
   mkdir -p cmd/myservice services/myservice
   sed '1,2d' docs/templates/service/main.go > cmd/myservice/main.go   # 刪掉 `//go:build ignore`
   cp docs/templates/service/service.yaml services/myservice/service.yaml
   ```
   改掉 `main.go` 的 `name`（決定 socket 檔名）與 `service.yaml` 的 `id`／`exec`／`socket`；`id` 必須等於資料夾名稱。
2. 服務的 gRPC 介面放在 `proto/webos/<名稱>/`，用 `make proto` 產生程式碼，在 `main.go` 註冊。
3. `make build`（`cmd/*` 會被自動建置到 `bin/`）→ `make validate-manifests`（檢查 schema、路徑規則、依賴循環）。
4. 部署：原生部署重新啟動 service-manager 即可；Compose 部署要重新建置映像（`docker compose up -d --build`，Dockerfile 會把 `cmd/*` 與 `services/` 一起打包）。

不是 Go 的服務：任何能在 `socket` 路徑上提供 gRPC（`health: grpc` 需實作 `grpc.health.v1`）或只是接受連線（`health: socket`）的程式都可以；`exec` 一樣要放在 `bin` 目錄下。

## 2. service.yaml 欄位

權威的驗證在 `internal/svcmgr/manifest.go`；JSON Schema 在 [`services/service.schema.json`](../services/service.schema.json)（兩者由測試保持同步）。未知欄位視為錯誤。

| 欄位 | 說明 |
|---|---|
| `id` | `[a-z][a-z0-9-]*`，等於資料夾名稱 |
| `runtime` | `process`（已實作）；`docker`／`remote`／`systemd` 保留 |
| `exec`／`args`／`env` | `exec` 必須在 `${BIN_DIR}` 之下；`env` 不可設定 `PATH`、`LD_*` |
| `pass_config` | `true` 時以 service-manager 自己的 `-config` 路徑啟動服務 |
| `socket` | 必須在 `${SOCKET_DIR}` 之下、副檔名 `.sock` |
| `start_mode` | `always`｜`on_demand`（有 App 開啟才啟動，閒置 `idle_timeout` 後停止）｜`manual` |
| `health` | `grpc`（`grpc.health.v1`）｜`socket`（只確認可連線） |
| `memory_mb`／`memory_limit_mb` | 預估記憶體（全域預算檢查用）／硬上限（實測 RSS 超過即終止） |
| `depends_on` | 先啟動、後停止的服務；不可循環 |
| `used_by_apps` | 前端 App id；該 App 的視窗開啟時自動取得 lease，關閉時釋放 |
| `restart` | `policy`（`on_failure`｜`always`｜`never`）、`max_retries`、`backoff`（如 `1s..60s`） |

路徑變數只有 `${BIN_DIR}`、`${SOCKET_DIR}`、`${DATA_DIR}`；相對路徑與 `..` 一律拒絕。`privileged`、`cap_add`、host network、未以 digest 固定的映像一律拒絕（決策 D3A-2）。

## 3. 服務與 Gateway、前端的關係

- **註冊**：`rpc.KeepRegistered` 向 Gateway 註冊並持續心跳，Gateway 重啟後自動重新註冊。
- **身分**：Gateway 在 gRPC metadata 帶入使用者身分，服務以 `rpc.ServerOptions` 的攔截器取得，不要自行解析 Cookie。
- **檔案**：服務不直接讀寫使用者檔案，一律經 fs-service（VFS）以使用者身分存取，才能套用 volume 權限；見 `internal/eda/stage.go`。
- **背景任務**：長時間工作註冊成 job-service 的任務類型（`internal/jobs/eda.go` 是範例），進度與取消走統一介面；任務執行期間向 service-manager 持有目標服務的 lease，避免被閒置停止。
- **前端**：App 在 `web/src/apps.ts` 註冊，頁面加到 `web/vite.config.ts` 的 `APP_PAGES`；App 的 `services` 欄位列出需要的服務 id，開啟視窗時由殼層取得 lease 並等到 `ready`。
- **設定**：服務專屬設定加到 `internal/common/config.go`（YAML 區塊 + 驗證 + 測試），並更新 `docs/config.example.yaml`。

## 4. 測試與驗證

- 單元測試與 `make test`；manifest 錯誤與惡意範例見 `internal/svcmgr/manifest_test.go`。
- 整合：照 `scripts/smoke-eda.sh` 的寫法，用實際二進位啟動 Gateway + service-manager，驗證啟動、lease、閒置停止與當機重啟。
- 資源：`scripts/measure-memory.sh` 量測加入服務後的常駐記憶體曲線。
