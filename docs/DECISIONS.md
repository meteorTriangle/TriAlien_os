# 設計決策紀錄

規格不明確時採取的做法（皆為簡單且可逆）。

## Phase 0

| # | 決策 | 理由 / 如何回復 |
|---|---|---|
| D0-1 | 專案根目錄即工作區根目錄（`TriAlien_os/`），不另建 `webos/` 子目錄；Go module 路徑為 `webos`。 | PLAN.md 已在此目錄。之後若要搬遷或改 module 路徑，以 `go mod edit -module` 與全域取代即可。 |
| D0-2 | 設定優先序：預設值 < YAML 檔（`-config`）< 環境變數（前綴 `WEBOS_`）。YAML 使用嚴格解碼（未知欄位視為錯誤）。 | 避免拼錯欄位被靜默忽略。 |
| D0-3 | 結構化日誌使用標準函式庫 `log/slog`（JSON/Text），不引入第三方日誌套件。 | 符合「不要加規格沒有的依賴」。 |
| D0-4 | 外部傳入的 `X-Request-ID` 僅在符合 `^[A-Za-z0-9._-]{1,64}$` 時沿用，否則重新產生 128-bit 隨機 ID。 | 防止日誌注入與超長值。 |
| D0-5 | 存取日誌只記錄 `URL.Path`，不記錄 query string 與標頭。 | 安全清單：日誌不得記錄密碼或 Session token。 |
| D0-6 | Gateway 預設只監聽 `127.0.0.1:3056`。 | 預設不對外暴露；對外由反向代理（Phase 9）或設定變更。 |
| D0-7 | 使用 buf v2 設定；生成碼輸出到 `internal/pb/`（規格目錄未列出此處）。`make proto` 在 `proto/` 無檔案時略過。 | Phase 4 才定義 .proto；屆時可再調整輸出路徑。 |
| D0-8 | Phase 0 只建立 `cmd/gateway`；其他服務的 `cmd/*` 於各自 Phase 建立。Makefile 自動偵測 `cmd/*/`。 | 空目錄無法 `go build`，且不應提前實作。 |
| D0-9 | 除規格要求的 `build-arm64`，另加 `build-amd64`、`build-all`、`test-race`、`vet`、`clean`。`make test` 會先跑 `go vet`。 | 使用者要求同步確認 x86-64 與 arm64 編譯狀況。 |
| D0-10 | 所有建置使用 `CGO_ENABLED=0 -trimpath -ldflags '-s -w'`。 | 純 Go 靜態二進位，可直接部署到 RPi4。 |

## Phase 1

| # | 決策 | 理由 / 如何回復 |
|---|---|---|
| D1-1 | 含 `..` 的路徑直接拒絕（不正規化後放行）。VFS 不做 URL 解碼，但任何片段經最多 3 層百分號解碼後若成為 `.`、`..` 或含 `/`、`\`、NUL 也拒絕。反斜線、控制字元、無效 UTF-8 一律拒絕；路徑上限 4096 位元組、名稱上限 255。 | 縱深防禦：即使上層（Gateway）漏解碼或多解碼也不會穿越。代價是少數合法但怪異的檔名（如 `%2e%2e`）無法使用。 |
| D1-2 | volume 名稱限 `^[a-z][a-z0-9_-]{0,31}$`；UserID 限 `^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$`，不符者無任何權限。 | UserID 會成為 per-user 目錄名，必須無法構成路徑。 |
| D1-3 | 權限：owner → admin；群組 admin ⊇ write ⊇ read，取最高者；per-user volume 中使用者對自己的目錄為 admin。Copy 需來源 read + 目的地 write；Move 需兩端 write。admin 在本 Phase 的檔案操作上等同 write，保留給後續管理功能。 | 最簡模型；Phase 2 由驗證模組提供 `Principal`。 |
| D1-4 | 權限檢查先於任何檔案系統存取；未授權者對不存在的路徑也得到 `ErrPermission`。 | 防止探測檔案是否存在。 |
| D1-5 | 符號連結：每個中間片段（及需跟隨時的最後片段）以 `EvalSymlinks` 解析並確認仍在使用者的根目錄內；懸空連結與迴圈視為 `ErrEscape`。Delete/Move 作用在連結本身；List/Search 不跟隨；Copy 頂層跟隨（必在根目錄內），目錄樹內的連結與特殊檔案略過。**（升級後）** 上述檢查只是用來產生明確錯誤的前置檢查；所有實際操作都經 `os.Root`（volume 根與 per-user 根各一個 Root），由 Go 標準函式庫保證不離開根目錄，消除 TOCTOU。跨 Root 搬移使用「經 Root 開啟的父目錄 fd + `renameat(2)`」。開檔用 `O_NONBLOCK` 並 fstat 確認為一般檔案。 | 規格要求 `EvalSymlinks` 後驗證；`os.Root` 自 Go 1.24 起提供，1.25 起有 Rename/RemoveAll。 |
| D1-6 | 原子寫入：同目錄建立 `.webos-tmp-<隨機>`（`O_EXCL|O_NOFOLLOW`）→ 寫入 → fsync → rename。此前綴為保留名稱：VFS 拒絕存取、List/Search/Copy 隱藏。同時寫入同一檔案時最後 rename 者勝出。 | rename 在同一檔案系統上為原子操作。 |
| D1-7 | Move/Copy/Mkdir 不覆寫已存在的目的地（`ErrExist`）；Write 會覆寫。用 64 條帶的行程內鎖保護「檢查不存在 → rename」。 | 避免意外覆寫；`renameat2(RENAME_NOREPLACE)` 需 `x/sys`。 |
| D1-8 | Copy 先完整複製到目的地同目錄的暫存名稱，成功後才 rename；失敗或取消時刪除暫存。Move 遇 `EXDEV`（跨檔案系統）時改用同一機制複製後刪除來源。 | 不留下半成品。 |
| D1-9 | 回收桶為 volume 選項 `trash`；位於（使用者）根目錄 `.trash/`，項目名為 `<原名截至 200 位元組>.<UTC 時間戳>`。回收桶內刪除為永久刪除；`.trash` 本身不可搬移；Search 預設略過回收桶。`.trash` 若不是真正目錄則 `ErrEscape`。 | 最簡可用；還原功能留到檔案管理員（Phase 8）。 |
| D1-10 | 變動事件以 `Options.OnEvent` 同步回呼，只在操作成功後送出；Phase 3 改接事件匯流排。 | 不提前實作 eventbus。 |
| D1-11 | 錯誤以 `*PathError{Op, Path(虛擬), Err(類別)}` 回傳，`Cause()` 保留原始錯誤僅供伺服器日誌。`Open` 回傳的 `File` 介面不提供 `Name()`。 | 錯誤訊息不得洩漏實體路徑。 |
| D1-12 | Mkdir 只建立單層；Search 為檔名不分大小寫子字串比對，預設 200 筆、上限 1000。 | 最簡；需要時再擴充。 |
| D1-13 | 新檔權限 0640、新目錄 0750。名稱無法通過驗證的既有項目（在 VFS 外建立）在 List/Search 中隱藏。 | 最小權限；避免列出無法操作的項目。 |

## Phase 2

| # | 決策 | 理由 |
|---|---|---|
| D2-1 | argon2id m=19MiB、t=2、p=1（OWASP 最低建議），同時最多雜湊 2 個。 | RPi4 記憶體有限。 |
| D2-2 | 只用 cookie（HttpOnly、SameSite=Strict、可設定 Secure），不提供 Bearer token。 | 前端是同源 SPA，不需要 Bearer；減少 token 外洩面。 |
| D2-3 | 會改變狀態的請求必須帶 `X-Requested-With: webos` 標頭。 | 在 SameSite 之外再加一層 CSRF 防護（跨站表單無法設定自訂標頭）。 |
| D2-4 | 沒有公開註冊；帳號由 admin API 或 CLI `gateway useradd` 建立。 | 家用 NAS 情境。 |
| D2-5 | 節流同時套用在帳號與 IP 上；登入成功時清除帳號鍵；未知帳號也會跑 dummy hash。 | 防止暴力破解與帳號列舉。 |
| D2-6 | session TTL 固定（預設 24h），不滑動延長；DB 只存 token 的 SHA-256。 | DB 外洩時 token 無法直接使用。 |
| D2-7 | 使用者 ID 不分大小寫唯一。 | 防止 `Root`/`root` 仿冒。 |
| D2-8 | 新增 `internal/db` 套件（不在規格目錄中），auth DB 位於 `<data_dir>/auth.db`。 | auth 與 job-service 共用 SQLite 設定。 |
| D2-9 | 安全標頭：nosniff、Referrer-Policy same-origin、X-Frame-Options SAMEORIGIN。 | 基本防護；iframe app 是同源。 |

## Phase 3

| # | 決策 | 理由 |
|---|---|---|
| D3-1 | 預設丟棄策略是 DropNewest；WebSocket 訂閱使用 DropOldest（保留最新狀態）。 | 兩種情境都能使用。 |
| D3-2 | 註冊回傳隨機 instance ID，心跳與取消註冊都要帶上它。 | 重啟後的舊行程不會覆蓋新行程的狀態。 |
| D3-3 | 服務名稱、版本、副檔名、動作以白名單正則驗證，並限制數量。 | 這些內容會顯示在前端，需防止 XSS 與濫用。 |
| D3-4 | 預設 TTL 15s，每 TTL/3 掃描一次。 | 可設定。 |

## Phase 4

| # | 決策 | 理由 |
|---|---|---|
| D4-1 | Gateway 自己持有一個 VFS 實例處理上傳／下載；其他操作經 fs-service。 | 規格要求大檔不經 gRPC；兩者使用相同的 volume 設定與權限寫法。 |
| D4-2 | 服務信任 gRPC metadata 中的身分。 | socket 只有服務帳號可連線（目錄 0700、socket 0600）；metadata 仍會驗證格式。 |
| D4-3 | 註冊服務由 Gateway 以 gRPC 提供於 `gateway.sock`。 | 服務端不需要 HTTP 用戶端；與其他通訊一致。 |
| D4-4 | 上傳：`POST /api/fs/upload?path=`，本文為原始位元組（非 multipart）；覆寫需 `overwrite=1`。 | 串流最簡單，記憶體固定；前端可直接傳 `File` 物件。 |
| D4-5 | 下載一律 `attachment` + `octet-stream` + `CSP: sandbox`。 | 使用者上傳的 HTML/SVG 不會以本站來源執行。Phase 8 的媒體檢視會另外設計 inline 白名單。 |
| D4-6 | 無法讀取整個 volume 時回 403（volume 名稱並非秘密）；volume 內的項目仍依 Phase 1 規則。 | 沿用 VFS 行為。 |
| D4-7 | HTTP 狀態對應：InvalidArgument 400、PermissionDenied 403、NotFound 404、AlreadyExists/FailedPrecondition 409、Unavailable 503、其他 500（訊息一律為通用字串）。 | 定義於 `rpc.HTTPStatus`。 |
| D4-8 | 服務啟動時用 `EnsureVolumeRoots` 建立缺少的 volume 根目錄（0750）。 | 首次啟動即可使用。 |

## Phase 5

| # | 決策 | 理由 |
|---|---|---|
| D5-1 | 任務狀態存在 SQLite（`<data_dir>/jobs.db`）；排程以交易「取出最舊的 queued 任務並改為 running」。 | 不需外部佇列；重啟後可恢復。 |
| D5-2 | 重啟或關閉時，running 的任務改回 queued 並從頭重新執行（至少執行一次），處理器必須可以重複執行。 | 無法得知中斷時處理器做到哪裡；不採用中斷即失敗，以免使用者需要手動重送。 |
| D5-3 | 進度每次回報都更新記憶體並發布到匯流排，但每個任務每秒最多寫一次資料庫。 | 減少 SD 卡／SSD 寫入。 |
| D5-4 | 執行中的任務被取消時，回傳時狀態仍是 running，等處理器返回才變成 canceled；處理器已成功返回則以成功為準。 | 不強制終止 goroutine（Go 無法安全做到）。 |
| D5-5 | 權限：擁有者或 admin 才能存取任務；無權限時回 NotFound。 | 不洩漏任務 ID 是否存在。 |
| D5-6 | WebSocket 使用 `github.com/coder/websocket`。 | 標準函式庫沒有 WebSocket；這個套件小、無其他依賴、支援 context，並預設檢查 Origin。 |
| D5-7 | `/ws` 只推送；客戶端送出的資料訊息會讓連線以 1008 關閉。訂閱內容固定為該使用者有權看到的全部事件，由前端自行過濾。 | 協定最簡單、攻擊面最小；事件量很小。 |
| D5-8 | 每個 `/ws` 連線各自開啟上游 `Watch` 串流（fs、job）。 | 權限過濾在服務端完成，Gateway 不需複製權限邏輯；連線數在個人／家用規模內很少。 |
| D5-9 | 輸出佇列 256 筆，滿時丟棄新訊息並記錄數量；寫入逾時 10 s；每 30 s ping。 | 慢客戶端不影響伺服器與其他連線。 |
| D5-10 | 連線期間每分鐘重新驗證 Session，並在 Session 到期時關閉（4001）；群組變更時以 1013 關閉，讓客戶端用新的身分重新連線。 | 登出／撤銷後不會繼續收到事件。 |
| D5-11 | 伺服器關閉時，透過 `RegisterOnShutdown` 以 1001 關閉 WebSocket（`http.Server.Shutdown` 不會等待被接管的連線）。 | 優雅關閉。 |

## Phase 6

| # | 決策 | 理由 |
|---|---|---|
| D6-1 | 系統數據直接讀 `/proc`、`/sys` 與 `statfs`，不使用 gopsutil 之類的套件。 | 只需要少數幾個檔案；不增加依賴；以 `fs.FS` 注入可測試。 |
| D6-2 | 所有已登入使用者都能看到系統數據；磁碟只回報 `data_dir` 與各 volume，並以名稱顯示。 | 唯讀且敏感度低；不揭露實體路徑與掛載點。 |
| D6-3 | sys 推送使用 DropOldest、緩衝 1。 | 慢客戶端只需要最新一筆。 |
| D6-4 | 終端機使用 `github.com/creack/pty`。 | 規格指定；純 Go、支援 arm64。 |
| D6-5 | 終端機只限 admin，Gateway 與 term-service 都檢查。 | 縱深防禦：即使 Gateway 有漏洞，服務仍會拒絕。 |
| D6-6 | 閒置的定義是「雙向都沒有資料」。 | 正在輸出的長指令（例如編譯）不會被中斷。 |
| D6-7 | 關閉時對整個工作階段（sid）送 SIGHUP，寬限 2 s 後對 shell 行程群組送 SIGKILL。使用 `/proc/*/stat` 找出同一工作階段的行程。 | 互動式 shell 的背景工作在其他行程群組，只對行程群組送訊號會漏掉；sid 在使用中時核心不會重複分配，不會誤殺其他行程。 |
| D6-8 | shell 只取得最小環境變數（TERM、HOME、SHELL、USER、LOGNAME、LANG、PATH）。 | 不洩漏服務的設定或機密。 |
| D6-9 | 同時最多 8 個終端機。 | 避免資源耗盡；RPi 上已足夠。 |
| D6-10 | `/ws/term` 用二進位幀傳終端機資料、文字幀傳 JSON 控制訊息；初始大小放在查詢參數。 | 資料不需要編碼；控制訊息容易擴充；開啟即可用正確的大小啟動 shell。 |

## Phase 7

| # | 決策 | 理由 |
|---|---|---|
| D7-1 | 前端只用 TypeScript 7、Vite 8、Vitest 5 三個開發依賴（版本固定），不使用 UI 框架與執行期套件。 | 符合規格「不用大型框架」；輸出小（殼層 gzip 約 8 kB），適合 RPi。 |
| D7-2 | 視窗管理拆成純模型（`wm/model.ts`，完整單元測試）與 DOM 視圖（`wm/view.ts`）。 | 不需要 jsdom 就能測試所有規則；視圖只負責畫面。 |
| D7-3 | App 以 iframe 載入，殼層與 App 只透過 `postMessage` 的 SDK 溝通（協定 `webos/1`，方法白名單）。內建 App 同源、不沙箱化；第三方 App 在 Phase 9 以沙箱化 iframe 與獨立來源處理。 | 內建 App 是同一份建置的第一方程式碼；沙箱化的不透明來源會讓 Vite 的 module script 需要 CORS，留給有實際需求時再處理。所有 App 都經由 SDK，日後切換到沙箱不影響 App 程式碼。 |
| D7-4 | 服務的檔案關聯：服務在註冊時宣告副檔名與動作，殼層用 `/apps/<服務名稱>/?path=&action=` 開啟服務提供的網頁介面（App id 為 `svc-<名稱>`）。內建 App 優先。 | 規格要求依 `/api/registry` 建立關聯，但沒有定義服務的介面；這是最簡單、可逆的約定，Phase 9 的外掛範本會正式化。 |
| D7-5 | 視窗版面存在 localStorage，鍵為 `webos.layout.v1:<user_id>`；讀回時視為不可信資料並完整驗證；未知 App 的視窗會被略過。 | 不需要伺服器端儲存；不同使用者互不影響；格式有版本號可升級。 |
| D7-6 | Gateway 以 `os.Root` 提供 `web_dir`，加上 CSP（無 `unsafe-inline`）、不列目錄、不提供隱藏檔；`/assets/` 檔名含雜湊，可長期快取，HTML 用 `no-cache`。路由註冊為 `/`（`GET /` 會與 `/api/` 衝突），由處理器限制方法。 | 安全預設值；更新前端後重新整理即可生效。 |
| D7-7 | 殼層樣式只用 CSSOM（`el.style.x = …`），`h()` 拒絕 `style` 屬性。 | 讓 CSP 可以禁止 inline style。 |
| D7-8 | 點選 iframe 內容時，SDK 自動送出 `window.focus`；另外以父視窗 `blur` 時的 `document.activeElement` 作為備援。 | iframe 內的點擊不會傳到殼層。 |
| D7-9 | `scripts/dev-run.sh` 預設建置前端並由 Gateway 提供；`--vite` 改用 Vite 開發伺服器（代理 API 與 WebSocket，Origin 與 Host 一致，可通過同源檢查）。 | 一個指令就能啟動完整系統。 |

## Phase 8

| # | 決策 | 理由 |
|---|---|---|
| D8-1 | `GET /api/fs/download?inline=1` 只對白名單中的媒體類型（圖片、影片、音訊）用對應的 Content-Type 回應，其他一律 `attachment`；一律附 `nosniff`、`Content-Security-Policy: sandbox`。SVG、HTML 不在白名單。 | 讓 `<img>`/`<video>` 可以直接用下載網址（含 HTTP Range），卻不讓使用者上傳的檔案在網站來源下執行腳本。 |
| D8-2 | 新增 `GET /api/fs/volumes`（名稱、是否可寫、是否有回收桶）。 | 檔案管理員需要知道哪些磁磟區可用、刪除時是進回收桶還是永久刪除。 |
| D8-3 | 上傳用 XMLHttpRequest（fetch 無法回報上傳進度），直接串流 Blob；進度與取消透過 SDK（`fs.upload` 進度訊息、`cancel`）傳回 App，視窗關閉時中止進行中的上傳。 | 不引入新依賴；大檔案不需要整個讀進記憶體。 |
| D8-4 | 貼上永遠不覆寫，名稱衝突時自動改名（`a (2).txt`）；拖放上傳遇到衆名時詢問（略過／保留兩者／覆寫）。 | 預設不會遺失資料；覆寫必須是使用者明確的選擇。 |
| D8-5 | 檔案管理員的剪貼簿存在 sessionStorage（依使用者分開，讀回時驗證），用 storage 事件同步同一分頁的其他視窗。 | 各視窗是獨立的 iframe，需要共用狀態；不使用系統剪貼簿（無法傳遞虛擬路徑，也需要權限）。 |
| D8-6 | 還原回收桶項目＝移到該磁磟區根目錄（名稱衝突時自動改名）。 | VFS 不記錄原位置；記錄需要新的資料格式，留待有需求時再做。 |
| D8-7 | 終端機不用 xterm.js，自己實作精簡的 VT 模擬器（`apps/terminal/vt.ts`，純邏輯、有測試），支援 SGR（含 256 色與 24-bit）、替代螢幕、捲動區域、寬字元、bracketed paste。 | PLAN 規定不加規格以外的依賴；xterm.js 不在規格內。不支援滑鼠回報與重新排版。 |
| D8-8 | 終端機 App 直接連線 `/ws/term`（不經過 SDK），只有管理員看得到（`adminOnly`），伺服器端仍檢查權限。 | SDK 是請求／回應模型，不適合串流；同源的內建 App 可以直接使用與 Cookie 相同的驗證。 |
| D8-9 | 終端機在沒有 bracketed paste 時，貼上多行文字前先確認；bracketed paste 內容中的 `ESC[200~`、`ESC[201~` 以迴圈移除（避免拼出結束序列）。 | 防止貼上內容直接執行指令或逃出貼上模式。 |
| D8-10 | 各 App 的 `style.css` 用 `@import` 引入 `shared/base.css`，不從 `main.ts` 匯入。 | Vite 把共用 chunk 的 CSS 放在 App 自己的 CSS 之後，會覆寫 App 的樣式（由瀏覽器驗收發現，`.empty` 的高度變成 100%）。 |

## Phase 21：圖形化 Git（git-service、憑證、自動同步、前端）

API 合約見 [GIT_API.md](./GIT_API.md)。安全底層 `internal/git/safe`（唯一允許執行 git 的地方）的威脅模型與三道防線見其套件註解與 `safe_test.go`。

### 核心後端（git-service、Gateway REST、背景任務）

#### 決策（D21-n）

| # | 決策 | 理由 |
|---|---|---|
| D21-1 | git-service 是 `start_mode: always` 的 process 服務（記憶體預算 24 MB，上限 256 MB），不是 PLAN 原本的 on_demand | 自動同步排程器需要常駐（GIT_API.md §4）；實測閒置 RSS 15.6 MB，10k commit 圖載入後 27 MB（HWM 29 MB） |
| D21-2 | 一切 git 呼叫只經 `safe.Runner`；每個 `Service.open()` 都先過 `safe.CheckRepo`（有快取），唯一例外是 `init`（尚不是 repo）與 `quarantine`（要修的正是通不過檢查的 repo） | 安全不靠每個操作各自記得檢查；`CheckRepo` 以設定／alternates 的 mtime 與大小快取，重複呼叫幾乎免費 |
| D21-3 | gRPC 介面：`Status`、`Graph` 為型別化訊息（輪詢與捲動的熱路徑）；其餘讀取與全部變更走 `Call(method, repo, params_json)` 信封；`ReadBlob` 串流原始位元組；`Run` 串流長時間操作的進度與結果 | 40 個端點各寫一組訊息的維護成本高而收益低；信封內的參數由 git-service 以 `DisallowUnknownFields` 嚴格解碼，驗證集中在一處 |
| D21-4 | 錯誤經 gRPC status 的 `google.rpc.ErrorInfo` 傳遞：`reason`＝API 錯誤碼、`metadata["detail"]`＝JSON；`git.FromStatus` 供 Gateway 與 job-service 使用 | 不另造錯誤協定；gRPC code 只是次要資訊（`unsafe_repo`→FailedPrecondition、`conflict`→Aborted…） |
| D21-5 | 伺服器端 lane 演算法：topo 順序、每個欄位記「等待哪個 commit」與顏色；線段在下一列確定後才定稿（匯入同一 commit 的多條線都指向該圓點）；第一個 parent 已在右側欄位時，把那條線向左併入圓點欄位，讓主線留在左邊；套用過濾（author／grep／pickaxe／path）時不畫圖（lane 0、無線段）因為 parent 不在結果內 | 客戶端只負責繪製與虛擬捲動；`skip` 需要重算前面各列的狀態（成本 O(skip+limit)，10k 全載入 0.6 s） |
| D21-6 | 本機 push（`<volume>:/path`）不用 `git push`，改為「在目標 repo 內以硬化的 git 執行 `fetch <來源> refspec`」；force_with_lease 由我們比對追蹤分支值後才加 `+` | `git push` 到本機路徑會在目標 repo 執行 `receive-pack`，其 hooks（pre-receive／update／post-receive…）不受本行程 `-c core.hooksPath` 約束（`GIT_CONFIG_PARAMETERS` 不傳給另一個 repo 的子行程）——這是使用者在自己的 bare repo 放 hook 就能讓服務帳號執行程式的路徑。以測試證明（`TestHooksNeverRunThroughService`，bare 內有全部 hook） |
| D21-7 | 所有遠端操作先解析 remote 名稱的網址，再以「明確網址＋refspec」呼叫 git（不依賴 remote 名稱）；本機遠端換成 `vfs.RealDir` 的實體路徑；clone 後把 `remote.origin.url` 改回 VFS 路徑；push 成功後手動 `update-ref` 追蹤分支並可 `--set-upstream-to` | runner 不允許額外 `-c`／環境變數，所以不能用 `url.<實體>.insteadOf`；`user:/x.git` 若直接交給 git 會被當成 scp 語法（ssh 連到主機 `user`） |
| D21-8 | 本機來源的檢查分兩種：fetch／pull 來源與 push 目標做完整 `CheckRepo`（`upload-pack` 會在來源 repo 內以不帶 `-c` 的環境執行）；clone 來源只做結構檢查（symlink 的 `.git`、gitfile、alternates、http-alternates 必須在同 volume），因為 `clone --local` 只複製檔案，不執行來源的任何東西 | 惡意 bare repo 能被 clone（內容安全），但不能被當成 fetch 來源直到設定被隔離；clone 另加 `--no-hardlinks --template= --no-recurse-submodules` |
| D21-9 | 所有路徑參數用 `:(literal)` pathspec 前綴傳給 git，且先過 `safe.ValidateRelPath`＋不含控制字元／雙引號；工作目錄的讀寫（`resolve`、`gitignore`、untracked diff、conflict 的 merged）一律經 `os.Root`＋逐層拒絕符號連結＋`O_NOFOLLOW` | 否則 `.gitignore -> .git/config` 之類的連結會把「寫檔」變成改寫 repo 設定；萬用字元不展開 |
| D21-10 | `stage-patch` 先解析並**重新輸出** patch：每個檔案必須有 `diff --git` 標頭；標頭中所有可能的路徑切分都要合法；拒絕引號／反斜線／tab、二進位 patch、未知標頭；hunk 行數以實際內容重算 | 交給 git 的就是驗證過的內容（不依賴 `--recount` 與 git 解析歧義）；客戶端組行級 patch 時不必精確算行數 |
| D21-11 | `/api/git/file` 以串流輸出並限制 16 MiB；HTML／XML／JS 一律以 `text/plain` 提供，另加 `Content-Security-Policy: sandbox`（與全域的 nosniff）；`download=1` 才加 `Content-Disposition: attachment` | 使用者 repo 的內容與 Gateway 同源，不能讓它以 text/html 被瀏覽器執行 |
| D21-12 | 背景任務 `git.clone｜fetch｜pull｜push`：Gateway 回 202 `{job_id}`；`groups` 一律由工作階段覆寫（含經通用 `POST /api/jobs` 提交 `git.*` 的情況，`cmd/gateway/jobs.go` 一行修改）；job-service 以擁有者身分呼叫 `Run` 串流並把進度轉成 `job.update`；任務錯誤格式 `[錯誤碼] 訊息` | 與 eda.export 相同的信任模型；git-service 為 always，所以不需要 lease |
| D21-13 | `safe.Opts` 新增 `Stderr io.Writer`（唯一對 safe 的修改，6 行，`safe` 測試全綠） | 進度（`--progress`）只在 stderr，Runner 原本只在結束時回傳 |
| D21-14 | fetch 的「更新了哪些 ref」以前後快照比對 `for-each-ref`（不使用 `fetch --porcelain`） | bookworm 的 git 2.39 沒有該選項（2.41 才有） |

#### 與 GIT_API.md 的差異與補充

- **新增（不破壞）欄位**：graph 每列多 `color`（圓點顏色索引）；status 多 `truncated`（超過 20,000 個檔案）；refs 多 `detached`，且 `head` 是分支名稱（detached 時是完整 SHA）；錯誤碼多 `internal`（500，訊息固定為 `internal error`）。
- **`total`**：graph 只在已走到歷史盡頭時才回 `total`（要先知道總數需要額外的 `rev-list --count`，大型 repo 要數秒）。
- **graph 過濾**：`author`／`grep`／`pickaxe`／`path` 任一存在時，列為平面清單（`lane: 0`、`edges: []`）。`author`／`grep` 為不分大小寫的固定字串比對（`-i -F`）。
- **變更端點的回應**：合約沒有定義；實作為 `{ok:true}`；`commit` 回 `{ok, sha}`；merge／rebase／cherry-pick／revert／reset／checkout／continue／abort／skip 回 `{ok, head}`；`init` 回 `{ok, created}`（已是 repo 時 `created:false`，不重新執行 git）；`quarantine` 回 `{removed:[{key,value}], still_unsafe?}`（結構性問題如 symlink 的 `.git` 無法隔離，會在 `still_unsafe` 說明）。
- **init** 會逐層建立不存在的目錄；以 `--template=` 建立（不複製範本 hooks）。
- **push 被拒絕**：HTTP/任務錯誤碼為 `git_failed`，`detail.reason` ∈ `non_fast_forward｜stale_info｜rejected`（合約沒有專屬錯誤碼）。
- **clone 的 `depth`** 對本機來源無效（git 的限制）；`branch`／`tag` 互斥；`dest` 名稱不可以 `.` 開頭。
- **status 與 diff 使用 `--ignore-submodules=all`**：不會進入 submodule（其設定屬於不受信的內容）；因此 submodule 狀態只有 `ok｜uninitialized｜unsafe_url`，不會有 `modified`。
- **stage-patch** 只接受 `git diff` 格式（每個檔案要有 `diff --git` 標頭）。
- **GET `/api/git/gitignore`** 檔案不存在時回空內容；寫入走 `POST`／`PUT /api/git/gitignore`（內部 method 為 `gitignore/put`）。同名的 GET／POST（`commit`、`resolve`、`gitignore`）在 git-service 內部 method 名稱不同（`commit/create`、`resolve/write`、`gitignore/put`），REST 路徑不變。
- **POST 本文上限** 2 MiB（stage-patch 的 patch 最大 1 MiB），而非全域的 64 KiB。

#### 驗證證據（git 2.43，本機實測）

- `go vet ./...` 乾淨；`gofmt -l cmd internal` 無輸出；`make validate-manifests`：6 manifests OK；`make build` 產生 `bin/git-service`。
- `go test ./internal/git/... ./cmd/gateway ./internal/jobs ./internal/common ./internal/rpc` 全綠。`internal/git`：31 個測試，覆蓋率 83.4%；以 `-race` 跑 gRPC／進度／lane／clone 相關測試無競態。
- **安全驗收（Service 層、真實 VFS、真實 git；每項都有「無防護時確實會執行」的對照組）**
  - (a) 26 種 hook 名稱 × 我們實作的每個操作（read、stage、commit、amend、checkout、branch、tag、merge、rebase、cherry-pick、revert、reset、stash、continue、resolve、init、remote、fetch、pull、push、clone）：標記檔不存在（`TestHooksNeverRunThroughService`；遠端 bare repo 內也有全部 hook）。
  - (b) 38 組危險設定（filter／diff／merge driver、alias、core.fsmonitor／sshCommand／pager／editor／askPass／gitProxy／hooksPath／worktree／attributesFile、remote.*.uploadpack／receivepack／vcs／proxy、`url.ext::….insteadOf`、include／includeIf、credential.helper、gpg.program、sequence.editor、uploadpack.packObjectsHook、submodule.*.update／url…），每組經 9 種操作＋fetch＋push：一律 `unsafe_repo`（`detail.{file,key,value,reason}`），標記檔不存在；`quarantine` 後 status／stage／commit 可用，標記檔仍不存在。
  - (c) `.git` 符號連結（指向他人 volume／volume 外）、gitfile（絕對與相對逃逸）、alternates（絕對與相對）、commondir：全部 `unsafe_repo`，quarantine 無法修復；clone 來源的 alternates 指向他人 volume → 拒絕且不留檔案；`user:/../bob/x` 類路徑 → 拒絕。
  - (d) shared volume：唯讀使用者（bob）13 個讀取端點全部成功、27 個變更端點與 fetch／pull／push／clone 全部 `forbidden`，repo 內容未變；無群組使用者全部被拒；有寫入權限者可操作；推到唯讀的遠端 → `forbidden`；他人的 `user:/` 無法定址。
  - (e) 惡意 bare 來源（hostile config＋全部 hooks＋`.gitmodules` 含 `ext::`／`-oProxyCommand`／`update=!cmd`＋`.gitattributes filter=pwn`＋gitlink）經 API clone：標記檔不存在、沒有 `.git/modules`、clone 的設定沒有繼承任何來源設定、沒有 hooks、submodule 目錄為空；之後 diff／stage／commit／checkout 都安全；把它當 fetch 來源 → `unsafe_repo`，隔離來源設定後可 fetch，仍無執行。含 `.git`／`.GIT` 項目的 commit（plumbing 製作）→ clone 失敗，沒有檔案寫進 `.git/hooks`。
  - (f) 參數注入：19 個 rev 欄位 × 17 種惡意值、10 個路徑欄位 × 15 種、12 個名稱欄位 × 33 種、remote url 與 clone url 的 25 種惡意網址（`--upload-pack=`、`-oProxyCommand=`、`ext::`、`fd::`、`file://`、絕對路徑、`git://`、私有／loopback／metadata 位址、內嵌密碼…）、clone／fetch／pull／push 的 dest／branch／tag／remote／depth，以及 repo 設定中藏的網址與 refspec：全部被拒（只允許 bad_request／not_found／forbidden），標記檔不存在；commit／tag／stash 訊息以 `-` 開頭時原樣保存。
- **hunk／行級 staging**：兩個 hunk 的檔案 → 只 stage 第二個 hunk；只 stage 第一個 hunk 內的一行；反向取消該行；最後與完整 stage 的 index 內容逐位元組相同。16 種惡意 patch（`../`、`.git/`、`.GIT/`、rename 到 repo 外／`.git/HEAD`、引號跳脫、絕對路徑、二進位、切分歧義、NUL…）全部 `bad_request` 且無副作用。
- **流程**：merge 衝突（`conflict`＋`detail.files`）→ `conflict` 端點取三個階段 → `resolve` → `continue`；abort；rebase 衝突 continue／abort／skip；cherry-pick 衝突 continue／abort；revert；reset soft／mixed／hard（hard 需 confirm）；stash push／apply／pop／drop（含 `-u` 與 index）；checkout（分支、tag／sha detached、`create`、dirty → `dirty`、`force`）。
- **本機 bare 遠端**（`<volume>:/path`）：clone（含 `branch`、`tag`）、fetch（回報更新、`prune`）、pull（ff-only／merge／rebase；分歧時 ff-only 失敗）、push（set_upstream、tags、新分支）、push 被拒（non-ff → `reason: non_fast_forward`）、force_with_lease（過期 → `stale_info`；fetch 後成功）、逾時被 kill 的 clone 不留半成品。
- **效能（10,000 commit，859 個合併，同時 4 條側枝，`fast-import` 產生；經 gRPC）**：graph 第一頁（limit 200）**64／62／72 ms**（目標 < 2 s）；以 5 頁×2000 完整載入 **692 ms**（行程內 602 ms）；最後一頁（skip 9800）114 ms；全部 10,000 列的 lane／edge 不變量成立（最大 lane 4）。**git-service 行程記憶體**：閒置 VmRSS 15.6 MB；載入後 VmRSS 27.4 MB、VmHWM 29.1 MB（不含短命的 git 子行程）。
- **Gateway**：fake gRPC git-service＋真實 service-manager／job-service／VFS：status／graph 型別化輸出、12 個 GET 的參數轉換（只轉送白名單參數）、26 個 POST 的對應（`repo` 抽出、其餘轉送）、PUT gitignore、9 種錯誤碼的 HTTP 狀態與 `detail`、內部錯誤不外洩、file 端點（content-type／sniff／HTML→text/plain／CSP／download／空檔／多 chunk 100 KB／413 `too_large`／404）、4 種背景任務（202、groups 取自工作階段、其他使用者看不到任務）、經 `/api/jobs` 提交 `git.*` 的 groups 覆寫、未登入 401、缺 `X-Requested-With` 403、service-manager 未設定 503。
- **真實二進位煙霧測試**（`scripts/smoke-git.sh`：gateway＋service-manager＋git-service＋job-service，暫存資料目錄）全部通過：init → 上傳 → stage → commit → branch → tag（annotated）→ `/api/git/file?rev=v1`（不 checkout，工作目錄仍是 3 行；v1 不存在 b.txt → 404）→ status／graph（lane 0、1 條線）／diff → push（job）→ clone（job，內容正確）→ clone 到已存在目錄（job 失敗：`[bad_request] destination already exists`）→ clone1 提交並 push → proj fetch（1 個更新）＋pull ff-only → push 被拒（`[git_failed] push rejected: …non-fast-forward…`）→ 惡意 repo `409 unsafe_repo`（`core.fsmonitor (.git/config)`）→ quarantine 移除 2 項後 200 → 缺 `X-Requested-With` → 403；標記檔始終不存在。

#### 已知缺口與未驗證項目

- **未實測**：HTTPS／SSH 遠端的 clone／fetch／push（沒有網路與 ssh 伺服器）；憑證經 `GIT_ASKPASS` 的完整流程（只有 `safe` 的單元測試）；Docker 映像（`apt-get install git openssh-client` 未建置）；bookworm 的 git 2.39（只在 2.43 上測；用到的選項最低需求 2.29：`--no-write-fetch-head`）。
- **SSRF**：`CheckHostPublic` 是 best-effort（DNS rebinding、HTTP 重新導向到私有位址無法完全防住）。
- **TOCTOU**：`vfs.RealDir` 的檢查與 git 使用之間存在極小的競態（VFS 已註明）；`resolve`／`gitignore` 寫檔以 `O_NOFOLLOW`＋`os.Root` 縮小窗口，但中間目錄元件在檢查後被換成指向 `.git` 的符號連結仍理論上可行。
- **任務重入**：job-service 異常終止後，執行中的 `git.clone` 會從頭重跑，此時 dest 已存在會失敗（需使用者清理）。
- **未處理**：互動式 rebase；cherry-pick／revert 合併 commit（`-m`）；submodule 的 `modified` 狀態與任何寫入；worktree（`commondir` 一律拒絕）；`stage-patch` 的二進位 patch；blame 的 `-M/-C`；`filelog` 只支援單一路徑。
- **status** 在超過 20,000 個檔案時截斷；`graph` 的 `skip+limit` 上限 200,000（深頁成本隨之線性增加，沒有跨請求快取）。
- **go.mod**：`google.golang.org/genproto/googleapis/rpc` 由 indirect 改為直接依賴（手動改，未執行 `go mod tidy`，因為 tidy 還會動到其他人的 go.sum）。
- **整合點**：`cmd/git-service/main.go` 的 `// SYNC-WIRING:` 註解處；`Service.Creds`／`Service.Identity` 為欄位（預設 `NoCredentials{}`、`DefaultIdentity{}`）。`cmd/gateway/server.go` 只加了一個區塊（`g.registerGitRoutes(api)`），另在 `cmd/gateway/jobs.go` 把 groups 覆寫的前綴判斷擴及 `git.`。

### 憑證與自動同步

#### 決策

- **D21S-1 兩個 SQLite 檔。** 憑證與作者身分在 `<data_dir>/git/git.db`（`internal/git/cred`），同步登錄與歷史在 `<data_dir>/git/sync.db`（`internal/git/gitsync`）。`internal/db` 以 `PRAGMA user_version` 管理遷移，兩個模組共用一個檔案會互搶版本號；分開後各自演進，也讓「只備份憑證」「重建同步登錄」彼此獨立。
- **D21S-2 密文綁定資料列。** AES-256-GCM，每個密文隨機 12 位元組 nonce；AAD＝`owner、id、kind、host、username`。攻擊者改資料庫（把權杖的 host 改成自己的主機、把別人的密文換進來）會解密失敗，而不是把權杖送到別處。主金鑰：`WEBOS_GIT_SECRET_KEY`（base64 32 位元組）優先，否則 `<data_dir>/git/secret.key`（首次使用 `O_EXCL|0600` 產生；群組／其他人可讀或是符號連結即拒絕啟動）。沒有金鑰輪替（見缺口）。
- **D21S-3 套件名 `gitsync`、目錄 `internal/git/gitsync`。** 任務文字同時出現 `internal/git/sync` 與 `internal/git/gitsync`；採後者，避免遮蔽標準庫 `sync`。
- **D21S-4 mirror 是「不覆蓋」的鏡像。** 用 `git clone --bare` 初始化，之後 `fetch --prune` 以**不強制**的 `refs/heads/*:refs/heads/*`、`refs/tags/*:refs/tags/*` 寫入。遠端改寫歷史（force-push）或移動標籤時，該 ref 被 git 拒絕、其他 ref 照常更新，狀態為 `diverged` 並在 `last_error` 列出被拒絕的 ref；本機的 ref 不會被覆蓋。理由：契約寫「永遠不做破壞性操作」，而 force-push 後的舊 commit 一旦被強制覆蓋就沒有東西可以救。代價：上游經常改寫歷史的分支會一直停在 `diverged`（使用者可刪除重建）。只鏡像 heads 與 tags（不含 `refs/pull/*` 等），與 `ls-remote --heads --tags` 的變動偵測範圍一致。
- **D21S-5 track 的 fetch 分兩步。** heads → `+refs/heads/*:refs/remotes/origin/*`（我們自己的追蹤 ref，可強制，並 `--prune`）；tags → `refs/tags/*:refs/tags/*`，**不強制、不 prune**：使用者本機的標籤不能被刪或被改（`--prune` 搭配 tags refspec 會刪掉遠端沒有的本機標籤，這是實測前就排除的陷阱）。標籤衝突只在歷史訊息中註記。
- **D21S-6 變動偵測。** 每次到期先 `git ls-remote --heads --tags`，把排序後的 `sha ref` 取 SHA-256 與上次成功的快照比較；只有不同才 fetch。初次 clone 的快照取自 clone **之前**的 ls-remote：clone 期間遠端若又前進，下一輪會多 fetch 一次，而不是漏掉。`behind>0` 或 `diverged` 時即使遠端沒動，也會做一次只看本機的重新評估（零網路），這樣使用者清掉工作目錄後會自動 fast-forward。
- **D21S-7 「工作目錄乾淨」= `git status --porcelain` 完全空白**（含未追蹤檔），且沒有進行中的 merge／rebase／cherry-pick／revert。比「只看已追蹤檔」保守：有未追蹤檔就不自動更新，改為 fetch＋記錄 `behind`。fast-forward 一律 `merge --ff-only`；目前分支不是追蹤分支時，若本機的追蹤分支可 ff，改用有舊值保護的 `update-ref`（不動工作目錄）。
- **D21S-8 排程。** 單一 goroutine＋最小堆積，睡到最近的到期時間（假時鐘測試證明閒置時不建立新的計時器）；`fire` 只把 id 放進佇列，由 `sync.concurrency` 個工作執行緒執行；同一個 sync 同時只會有一個執行，執行中又來的觸發合併成「結束後再跑一次」（手動＞webhook＞輪詢）。成功→`interval ±10%` 抖動；失敗→`interval×2^失敗次數`，上限 1 小時（interval 本身超過 1 小時則以 interval 為上限），之後再套 ±10% 並夾在上限內；成功歸零。
- **D21S-9 永久錯誤與暫時錯誤。** 目的地被刪、被換成別的 repo（origin 網址、第一個 commit、bare／一般種類都檢查）、擁有者失去 `dest` 的 write 權限 → `error`＋`paused`（不再輪詢，使用者 PATCH `paused:false` 才恢復）。網路、認證、遠端消失、不安全的 repo 設定 → `error`＋指數退避，恢復後自動回 `idle`。
- **D21S-10 Webhook。** HMAC 需要明文密鑰，所以密鑰以同一把主金鑰的 AES-GCM 密文存放（AAD 綁 sync id），回應只在建立時出現一次。驗證順序：Gateway 全域限流（讀本文之前）→ 1 MiB 本文上限 → git-service 全域限流（`rate_per_min`×4）→ 查 sync（不存在／未啟用 webhook 時用假密鑰做同樣的 HMAC，回應與簽章錯誤完全相同的 401）→ 常數時間驗證（GitHub／Gitea 的 HMAC-SHA256，GitLab 的 token）→ 該 sync 的限流（`rate_per_min`）→ 觸發一次 sync-now。重放無害。
- **D21S-11 askpass 只回答登記的主機（修改了 `internal/git/safe`）。** 實測發現：伺服器把 `ls-remote` 導向另一個主機（302）後，git 在新主機上再次詢問帳密，原本的 askpass 不分主機一律回答，權杖會被送給別的主機，等於繞過「host 必須完全相符」。修正：`safe.Credential` 新增選填欄位 `Host`，runner 以 `WEBOS_GIT_HOST` 傳給 askpass，`RunAskpassIfRequested` 只在提示中網址的主機（不分大小寫）等於它時才回答；`Host` 為空時行為不變。`cred.Resolve` 已填入 `Host`，所以核心不需任何修改就受益。`safe` 的既有測試全部維持綠燈，新增 `TestAskpassAnswersOnlyForTheRegisteredHost`；`TestHTTPSCredentialNotSentToRedirectTarget` 在修正前失敗（權杖到了第二台伺服器）、修正後通過。
- **D21S-12 擁有者被刪除。** git-service 沒有 auth 資料庫，只能靠 VFS 權限判斷擁有者是否還在。新增 `SyncService.OwnerRemoved`（需 admin）：暫停該使用者所有 sync（`error`）、刪除其憑證與身分；Gateway 的 `handleDeleteUser` 成功後盡力呼叫它（git-service 未啟動時只記日誌）。
- **D21S-13 錯誤訊息整理。** 進入 `last_error`／歷史的 git 錯誤：去掉 ssh 的 `@@@` 橫幅、主機金鑰變更改寫成一句話（原文含伺服器上的 known_hosts 路徑）、實體路徑換成 `<path>`、密鑰換成 `***`（縱深防禦）。
- **D21S-14 清除與建立目的地。** 建立時 `os.Mkdir` 自己建目的地（目標若是別人剛放的符號連結會 EEXIST），失敗只清除「`SameFile` 仍是我們建的那個目錄」；服務重啟後遇到未完成的 clone，只接受既有的**空**目錄。`?delete_files=1` 要求 write 權限，且 origin／第一個 commit 仍符合才刪（目錄被換成別的東西時拒絕），也不會刪 volume 根目錄。
- **D21S-15 本機遠端。** `<volume>:/path` 以擁有者身分用 `RealDir(read)` 解析，並先 `safe.CheckRepo` 來源 repo（來源 repo 的設定也不可信）；clone 用 `--no-hardlinks`。sync 記錄存虛擬路徑，origin 存實體路徑（實體路徑改變 → 判定被換掉而暫停）。
- **D21S-16 WebSocket 事件格式。** `{"type":"git.sync","sync":{id,name,state,old_head?,new_head?,new_commits?,error?}}`（與 `fs`／`job` 一樣：type＋同名欄位）。事件在 git-service 內經 eventbus 主題 `git.sync.<owner>` 發布，`SubscribeEvents` 串流只送給該使用者，Gateway 在每個 `/ws` 連線上開一條轉送（沿用 `relay` 的重試）。

#### 與 GIT_API.md 的差異（需同步修改合約）

1. 目錄是 `internal/git/gitsync`（不是 `internal/git/sync`），憑證與同步用兩個 SQLite（D21S-1）。
2. `POST /api/git/sync` 回 **202**，本文是「sync 物件＋（webhook:true 時）`webhook_secret`」（扁平，不是包一層）。
3. sync 物件多一個 `paused`（布林）；`last_checked`／`last_synced` 為空時省略。
4. 新增錯誤碼 `limit_exceeded`（429，每人 sync／憑證數量上限、webhook 限流）；`unauthorized`（401，webhook 簽章錯誤與未知 id，回應相同）。
5. `POST /api/git/webhook/{id}` 成功回 `202 {"status":"accepted"}`；本文超過 1 MiB 回 413。
6. mirror 用 `clone --bare`＋不強制 refspec，而非 `clone --mirror`／`fetch --prune --prune-tags`（D21S-4）；track 的 tags 不強制、不 prune（D21S-5）。
7. `interval_seconds` 小於 `sync.min_interval` 回 400（不是自動調整）；大於 7 天回 400。
8. 「工作目錄乾淨」包含未追蹤檔（D21S-7）。
9. 新增 gRPC：`SyncService.Webhook`（不需身分）、`SyncService.OwnerRemoved`（admin）、`SyncService.SubscribeEvents`。
10. `CredentialProvider.Resolve` 的 `kind` 參數是**遠端種類**（`https`／`http`／`ssh`；也接受 `https-token`／`ssh-key`）；明確指定的憑證不存在、不屬於呼叫者、種類或主機不符都回傳錯誤（不靜默退回無驗證），`https-token` 也允許用於 `http` 遠端（只有管理員開了 `allow_http` 才會有）。
11. 修改了 `internal/git/safe`（`Credential.Host`、askpass 主機檢查，D21S-11），並非「完全不碰」。
12. `ConfigFromCommon` 讀 `common.GitConfig`；Deps 另外多了可選的 `Bus`（共用 eventbus）與測試用的 `Getenv`／`Clock`／`Rand`。`RegisterSync` 回傳 `(stop, CredentialProvider, IdentityProvider, error)`。

#### 驗證證據（本機，git 2.43、Go 1.26、`-race`）

- `go build ./...`、`go vet ./internal/git/... ./cmd/gateway ./internal/common` 通過；`go test -race ./internal/git/cred ./internal/git/gitsync ./internal/git/safe ./cmd/gateway ./internal/common` 全綠（164 個測試／子測試通過；gitsync 118 s 含 SSH、真實 GitHub、30 秒最小間隔）。核心 `./internal/git` 測試同時通過（13.8 s）。
- **憑證**：AES-GCM 往返、錯誤金鑰、逐位元組竄改（每個位元組都被偵測）、截斷、AAD 錯誤；金鑰檔 0640/0604/0644/0660 與符號連結皆 fail closed；資料庫竄改（改 host、換密文）解密失敗；擁有者隔離（B 不能列出／解析／刪除 A 的憑證與 sync，且「別人的」與「不存在」的錯誤字串相同）；host 比對（`github.com.evil.net`、`api.github.com`、空字串都不符）；ssh 暫存金鑰 0600、路徑符合 shellSafe、`Cleanup` 刪除、重啟清除殘留；匯入私鑰驗證（passphrase 拒絕、垃圾拒絕、錯誤訊息不含內容）；每人 50 筆上限。
- **canary**：`TestSecretCanaryNeverLeaks`（cred）與 `TestHTTPSTokenViaAskpass`（真實 git＋HTTP 伺服器）把帶有 canary 的權杖跑過成功與失敗路徑，掃描 slog 輸出、所有錯誤字串、sync 的 `last_error`、歷史、事件，以及以包裝腳本記錄的 git 完整命令列：皆無 canary。gRPC 層也驗證回應不含密鑰。
- **排程**（假時鐘）：到期順序、重排、取消、過去時間立即觸發、閒置 200 ms 內不建立新的計時器、取消後立即結束；抖動 ±10%、退避逐次加倍、上限 1 小時（interval>1h 時以 interval 為上限）。
- **Webhook**：GitHub 文件的官方向量（`It's a Secret to Everybody`／`Hello, World!` → `757107ea…`）；GitHub／Gitea／GitLab 的正確、錯誤、缺少、截斷、奇數長度、非十六進位、過長、sha1 前綴、大寫十六進位；1 MiB 上限；per-sync 與全域限流（權杖桶，假時鐘補充）；未知 id／未啟用／錯誤簽章／無簽章／超大本文回傳同一個錯誤；密鑰只以密文存放且不在日誌。
- **端到端（本機 bare repo 當遠端，`<volume>:/path`）**：
  - track＋auto_pull：推兩個 commit，1 秒間隔下 **0.59–0.68 s** 後工作目錄更新；歷史有 `updated`（舊／新 head 正確、`new_commits=2`、trigger=poll）；匯流排收到 `syncing` 與 `idle(old_head,new_head,new_commits)` 事件；遠端不變時 3.5 s 內 `ls-remote` 持續增加而 **fetch 次數為 0**。
  - **真正的最小間隔 30 秒（不縮短）**：推送後 track 在 **30.0 s**、mirror 在 **30.1 s** 後取得新 commit。
  - mirror：新分支、新標籤（annotated）、新 commit、遠端刪除分支與標籤（prune）皆同步。
  - 髒工作目錄：只 fetch、`behind=1`、本機修改與未追蹤檔原封不動；使用者清乾淨後（遠端未再變動）自動 fast-forward。
  - 本機領先＋遠端前進 → `diverged`，本機 HEAD 與工作目錄不變；使用者自行 merge 後回 `idle`（`ahead=2`）。
  - force-push 的遠端：track 與 mirror 都 `diverged`，本機分支與檔案內容未被覆蓋，舊 commit 仍在；track 的 `refs/remotes/origin/main` 反映遠端新狀態。
  - 目的地被刪、被換成不相干的 repo、被換成 origin 相同但歷史不同的 repo → `error`＋`paused`，訊息分別指出原因，被換進來的 repo 未被動過；暫停後 2.5 s 內沒有任何 `ls-remote`。
  - 遠端消失：`error`、失敗次數累積（≥3）、有排程退避；遠端回來＋手動觸發 → 恢復 `idle`、失敗次數歸零、歷史有 `error` 紀錄。
  - webhook：間隔 1 小時的 sync，簽章錯誤的 webhook 不觸發；正確簽章後 **177–228 ms** 取得新 commit，歷史 trigger=`webhook`。
  - 惡意 repo：`.git/hooks/post-merge` 在自動 fast-forward 時不執行；`core.fsmonitor` 設定使 sync 以 `unsafe repository` 失敗且指令不執行。
  - 擁有者被移除 → 暫停＋憑證刪除；擁有者 ID 失效 → 暫停（write permission）；服務重啟後排程恢復並同步；歷史對連續的 up_to_date 只更新時間（4 s 內只有 clone＋1 筆）。
  - 關閉：有 git 行程進行中（包裝腳本 `sleep 120`）時 `stop` 在 **37–42 ms** 內完成，行程已被殺死（以 PID 確認）。
  - URL 政策：`ext::`、`fd::`、`file://`、絕對路徑、`git://`、以 `-` 開頭、內嵌密碼（錯誤訊息不回顯密碼）、明文 http、127.0.0.1／192.168.x／169.254.169.254／localhost／`[::1]`／私有 scp 位址、`..`、不存在的本機遠端、不存在的 volume、保留目錄 `.git`、目的地已存在、唯讀 volume、不存在的憑證、別人的憑證，全部拒絕且不留下 sync。
- **SSH（Docker：alpine＋openssh＋git，`-p 127.0.0.1:<隨機埠>:22`）**：以 `GenerateSSH` 產生的 ed25519 金鑰，經 `safe.Runner` 完成 push、ls-remote、clone、fetch；未授權的金鑰被拒絕；完整的 track sync 以同一把金鑰 clone 並在遠端新 commit 後 fast-forward；`known_hosts` 在第一次連線時記下 `[127.0.0.1]:<port>`（TOFU）；容器換新（主機金鑰改變）後 `ls-remote` 以 `REMOTE HOST IDENTIFICATION HAS CHANGED`／`Host key verification failed` 拒絕、`known_hosts` 未被修改、sync 進入 `error` 並退避；暫存金鑰檔全部清除；私鑰內容不在日誌。測試結束容器已移除（映像 `webos-git-sshd-test:1` 保留作快取）。
- **HTTPS 權杖（`git http-backend` CGI＋Basic 驗證）**：無憑證的 clone 被拒（401）；以儲存的權杖 clone、輪詢 fetch、fast-forward、push（askpass，經 `safe.Runner`）都成功（伺服器端看到 14 次成功、10 次拒絕的請求）；錯誤權杖 → `error`，`last_error` 為 `git ls-remote failed: remote: unauthorized; fatal: Authentication failed …`，不含權杖，失敗的 clone 不留下目錄；host 不符的憑證在建立時就被拒。
- **真實 GitHub**：`https://github.com/octocat/Hello-World.git`（track，`allow_private_hosts=false`，含 DNS 的私有位址檢查）clone 成功：分支 `master`、head `7fd1a60b…`、3 個 commit，2.8 s。
- **閒置資源（20 個 sync、interval 30 s、4 分鐘，測試行程內；10 個 track＋10 個 mirror，本機 bare repo）**：RSS 25 860 → 26 148 KiB（**+288 KiB**，峰值 26 788 KiB）；heap in use 1 952 → 2 496 KiB；goroutine 7 → 8；fd 21 → 22；服務行程 CPU 0.84 s（0.35% 單核）、git 子行程 CPU 2.31 s（0.96%）；`ls-remote` 158 次（預期 ≈160）、**fetch 0 次**。
- **Gateway**（假 gRPC 伺服器，`-race`）：未登入 401、登入但無 `X-Requested-With` 403（所有變更端點）；憑證／身分／sync 的欄位對應與 PATCH 的 optional 語意（明確的 `false`／空字串會被轉發，未給的欄位不轉發）；錯誤碼對應與內部錯誤不洩漏；webhook 不需 cookie 與 CSRF 標頭、轉送三種簽章標頭與原始本文、未知 id／格式錯誤的 id／簽章錯誤回應相同、格式錯誤的 id 不打到 git-service、超大本文 413、Gateway 全域限流（限額後不再轉發）；git-service 未連線時 503；`/ws` 的 `git.sync` 事件只送給擁有者；刪除使用者會呼叫 `OwnerRemoved`。

#### 已知缺口（未驗證或未做）

- **整合未實測**：Gateway 只對假的 gRPC 伺服器測過，`cmd/git-service/main.go` 的 `SYNC-WIRING` 由整合者接上後，尚未做「真正的 gateway→git-service socket→gitsync」端到端；前端 `web/src/events.ts` 需新增 `case 'git.sync'`（`msg.sync`）。
- **群組過期**：排程執行用「擁有者最後一次呼叫 sync API 時」記下的群組重建 principal；那之後群組被改，排程仍用舊群組直到下一次呼叫。VFS 目錄權限被撤銷則會在下次執行時暫停。
- **限制**：不支援空的遠端（clone 時 `remote has no branches`）；追蹤分支不能是標籤；沒有 submodule／LFS；webhook 密鑰無法輪替（只能刪除重建）；只驗證 SHA-256 簽章（GitHub 舊的 SHA-1 標頭不支援）。
- **webhook DoS**：未登入的垃圾請求會消耗全域額度（`rate_per_min`×4），暫時擋住合法 webhook（輪詢不受影響）；沒有 per-IP 限流。
- **mirror 的 diverged 不會自癒**：遠端改寫歷史後鏡像停在 `diverged`，需刪除重建（設計如此，D21S-4）。
- **SSRF**：`CheckHostPublic` 是盡力而為（DNS rebinding 仍可能）；`allow_private_hosts=true` 時完全不檢查。
- **憑證**：沒有主金鑰輪替；`ssh-key` 匯入只實測 ed25519（RSA／ECDSA 只經 x/crypto 解析路徑，未做端到端）；`data_dir` 路徑含空白或特殊字元時，ssh 金鑰操作會明確報錯（`GIT_SSH_COMMAND` 的 shellSafe 限制）。
- **資源數字的限制**：閒置量測在測試行程內（含測試二進位檔），對象是本機 file 傳輸的 `ls-remote`；經網路的 ls-remote 每次較貴。大型 repo 的 clone 記憶體／時間未測。工作池預設 2：兩個長時間的 clone 會讓其他 sync 排隊。
- **未測**：真實 Gitea／GitLab 的 webhook 與 clone、反向代理後的行為、arm64、核心與 gitsync 在同一個 `known_hosts` 上同時寫入。
- 環境備註：`gofmt -l` 目前只列出 `internal/common/config.go`（核心作者的 `GitConfig` 欄位對齊，不是本部分的檔案）；我誤用 `go build ./cmd/gateway` 覆寫了專案根目錄原本就有的未追蹤檔 `gateway`（舊的建置產物，沒有任何檔案引用它）。

### 前端 App

#### 1. 產出

`web/apps/git/`（App id `git`、標題「Git」、`services: ['git-service']`）：

- 純邏輯（皆有單元測試）：`model.ts`（網址狀態、最近 repo、狀態分組、錯誤文字、同步顯示）、`graph.ts`（lane／edges → 線段、可見範圍、分頁快取 `GraphStore`）、`diff.ts`（unified diff 解析、字詞差異、並排配對、折疊、導覽、行選取）、`patch.ts`（行級／區塊級 patch 建構）、`merge3.ts`（diff3）、`lcs.ts`（Myers）、`client.ts`（HTTP 客戶端、`unavailable` 重試）、`jobs.ts`、`events.ts`。
- 畫面：`views/graph.ts`（canvas 虛擬捲動）、`commit.ts`、`diffpane.ts`、`changes.ts`、`conflict.ts`、`files.ts`（含 blame／檔案歷史／比較）、`branches.ts`、`sync.ts`（含 `SyncStore`）、`settings.ts`、`search.ts`、`picker.ts`（ref／資料夾選擇）；`ops.ts`（merge／rebase／reset…等操作與對話框）、`ctx.ts`（共用狀態）、`main.ts`。
- `mock/server.ts`：記憶體內的 mock 後端（node 內建型別剝除即可執行：`node apps/git/mock/server.ts`；環境變數 `MOCK_PORT`／`MOCK_DELAY`／`MOCK_UNAVAILABLE`／`MOCK_SYNC_NEW_MS`／`MOCK_NO_TOTAL`）。含 demo repo（分支、合併、標籤、附註標籤、含 HTML 的 commit 訊息與檔名、無換行檔案、圖片／PDF／3 MB 大檔、工作目錄變更與未追蹤檔案）、衝突中的 repo、**一萬個 commit** 的合成 repo、unsafe／非 repo 的資料夾、同步（建立後約 `MOCK_SYNC_NEW_MS` 毫秒「收到」新 commit 並推送 `git.sync`）、最小的 `/ws`（手寫 WebSocket 握手，只推送事件）。`stage-patch` 在 mock 內以嚴格的 hunk 位置與行數檢查套用（不容忍位移），所以 UI 組出的 patch 會被實際驗證。
- 殼層／註冊（各一個最小修改）：`web/src/apps.ts`（註冊）、`web/vite.config.ts`（`APP_PAGES`）。為了讓 `git.sync` 事件能到達 iframe，另有兩處**必要的最小殼層修改**：`web/src/sdk/protocol.ts`（`TOPICS` 加 `'git.sync'`）、`web/src/events.ts`（`/ws` 訊息 `type:'git.sync'` → `onEvent('git.sync', …)`，含 `events.test.ts`）。`web/apps/files/main.ts`：資料夾右鍵選單在 `.git` 存在時加「在 Git 開啟」（先 `fs.stat(<dir>/.git)` 再顯示選單）。

#### 2. 決策

- **D21F-1 commit graph 用 canvas 虛擬捲動。** 只畫可見列（`visibleRange`），DOM 固定（一個 sizer）；伺服器的 `lane`／`edges` 直接換成線段（`edgeSegments`，從本列圓心到下一列圓心，換欄用貝茲曲線）。原因：一萬列 DOM 回收仍要維護大量節點與文字量測；canvas 的每幀成本與列數無關。代價：文字不可選取，無障礙改用 `role=listbox`＋`aria-activedescendant` 指向一個隱藏的選項（讀出選取列的摘要），鍵盤可用方向鍵／PageUp／PageDown／Home／End，右鍵選單可用 context-menu 鍵。
- **D21F-2 patch 語意與「檔尾無換行」。** 暫存（forward，套用到 index）：未選取的刪除變上下文、未選取的新增省略；取消暫存（reverse，`-R`）：未選取的新增變上下文、未選取的刪除省略。新檔案／刪除檔案：整個選取用 `new file`／`deleted file` 形式，部分選取自動退成修改形式；改名＋全選用 rename 形式，部分選取保留改名（以新路徑的修改形式）。「`\ No newline at end of file`」附屬於前一行，行被省略就一起省略；若「有註記的被轉成上下文的行」之後還有被選取的相反類型行，會自動把該行與同一變更區塊內較前的相反類型行一併納入（否則 patch 會描述不存在的檔案內容）。驗證方式：測試用**真正的 git** 建 repo → `git diff` → 解析 → 組 patch → `git apply --cached --check`（不用 `--recount`，行數必須精確）→ 套用並比對 index 內容。
- **D21F-3 前端自帶 `/api/git` 客戶端（`client.ts`），不經殼層 SDK。** SDK 沒有 git 方法，且其他 App（kicad…）也直接呼叫 `/api/*`；需要 `{error,message,detail}` 的完整錯誤（`GitError`）與 `unavailable` 自動重試（0.5 s 起、上限 3 s、最多 30 次≈1 分鐘，期間顯示「Git 服務啟動中」橫幅），`src/api.ts` 的 `ApiError` 只保留 message。所有非 GET 帶 `X-Requested-With: webos`（mock 會對缺少的請求回 403，browser 測試因此涵蓋）。
- **D21F-4 事件。** 嵌入殼層時用 SDK 的 `job` 與新增的 `git.sync` 主題（`events.subscribe`）；獨立開啟（開發、mock、分享連結）時用 `src/events.ts` 的 `EventStream` 自己連 `/ws`。任務追蹤（`Jobs`）以事件為主、每 2 秒輪詢 `/api/jobs/{id}` 為備援。「`job.update`」在此程式碼庫裡實際是 `job` 主題＋`Job` 物件（`progress` 為 0..1）。
- **D21F-5 狀態全在網址。** `?repo=&rev=&view=&path=&base=&sha=`，值經過驗證（`parseUrlState` 拒絕 `..`、以 `-` 開頭的 rev、非 VFS 路徑）；有 `rev` 就是唯讀「檢視」模式：變更分頁隱藏、所有變更操作停用、橫幅顯示「檢視標籤／分支／commit」並提供「檢出（detached）」（分支則「切換到此分支」）與「回到 HEAD」。「複製連結」複製目前畫面網址（獨立頁面網址 `/apps/git/?…`）。
- **D21F-6 未追蹤檔案也能行級暫存。** 合約的 `diff?mode=worktree` 不含未追蹤檔案，因此由前端讀 `fs`（`<repo>/<path>`，≤512 KiB 的文字）組出「全部是新增」的 `FileDiff`，用同一個 patch 建構器送 `new file` patch。
- **D21F-7 mock 為單一檔案。** Node 型別剝除不支援參數屬性，且 `tsc` 不允許 `.ts` 副檔名的相互匯入，所以 `mock/server.ts` 自給自足；專案沒有 `@types/node`，以 `apps/git/node-shims.d.ts` 補最小宣告。
- **D21F-8 不加第三方相依。** Myers diff、diff3、字詞切分（含 CJK 逐字）、lane 繪製、WebSocket 握手（mock）都自己寫。
- **D21F-9 衝突解決器。** 以行為單位的 diff3（`merge3.ts`）切成 stable／ours／theirs／same／conflict；每個衝突可選 ours／theirs／兩者（兩種順序）／共同祖先，結果是可編輯的 `<textarea>`（手動編輯後再按選項會先確認覆蓋）；未解決的衝突輸出標準衝突標記，送出前若仍含標記會要求確認。三個欄位依比例同步捲動。
- **D21F-10 `git.sync` 的「新 commit」指示。** 以 localStorage 記每個 sync 看過的 head（第一次看到不算新）；事件含 `new_commits` 或 head 變動 → toast（附「查看」）＋「同步」分頁徽章＋列的「● 新 commit」；殼層內且視窗沒焦點時另用 `webos.notify`。點「開啟」＝唯讀檢視該 repo 的最新 head（`rev=<head>`、graph 顯示所有 ref，可瀏覽新 commit 與標籤）。
- **D21F-11 安全。** 所有 repo 內容（commit 訊息、作者、檔名、diff、blame、搜尋結果、ref 名稱、錯誤訊息）一律以 text node／`textContent` 插入；無 `innerHTML`／`eval`／inline script／inline style 屬性（有原始碼掃描測試）；`unsafe_repo` 顯示 file／key／value／reason 並提供「隔離危險設定」（需確認），不提供任何「忽略」選項；憑證密鑰只在建立時送出（`type=password`／textarea），之後清單與公鑰對話框都不含密鑰。
- **D21F-12 驗證用建置輸出放到替代目錄。** `web/dist` 是 Gateway 提供的內容，為避免動到它，我用 `vite build --outDir scratch/dist-check`（與 `npm run build` 相同設定）驗證；`tsc -p .` 與 vitest 正常執行。

#### 3. 與 `docs/GIT_API.md` 的問題與假設（請後端／合約擁有者確認）

1. **`git.sync` 的 WebSocket 訊息格式未規定**（只有 `{id,name,state,…}`）。前端假設 `/ws` 推送 `{"type":"git.sync","sync":{…}}`（也接受 `git_sync`／`data` 欄位名稱）；Gateway 的 `wsMessage` 與 `relay` 需要新增這個 `type`，否則前端收不到。
2. **變更端點的回應本文未規定。** 前端只依賴：`POST /sync` 回傳 sync 物件（含 `id`，`webhook:true` 時含一次性 `webhook_secret`）、`POST /credentials` 與 `/credentials/ssh/generate` 回傳憑證紀錄（SSH 產生時含 `public_key`、`fingerprint`）、`POST /quarantine` 回傳 `{removed:[…]}`、clone／fetch／pull／push 回 `202 {job_id}` 且 clone 的 `result` 為 `{repo,head}`；其餘變更端點的本文一律忽略（成功後前端重新讀 `status`＋`refs`）。
3. **`diff.files[].status` 的詞彙未規定**：前端同時接受單字元（`A/M/D/R/C/T`）與英文單字（`added/modified/…`）；`diff` 也沒有檔案模式，patch 一律用 `100644`（新增／刪除形式；`git apply` 對刪除只檢查型別位元，實測可用，但可執行檔新增會被暫存為 644）。建議在 diff 檔案物件加 `mode`／`old_mode`（型別已預留可選的 `mode`）。
4. **「檔尾無換行」註記**：假設 `lines[]` 內以 `{t:"meta", text:"\\ No newline at end of file"}` 表示且 `text` 不含行尾換行。
5. **`filelog` 回應外層格式**未規定：假設 `{rows:[…]}`；`blame`、`search` 依合約。`search type=content` 的結果假設 `sha` 為被搜尋的 rev 的 commit。
6. **`checkout` 沒有 `start`**：以遠端分支建立本機分支改用 `branch/create{name,start,checkout:true}`。`discard` 對**未追蹤檔案**的行為未規定，前端不提供捨棄未追蹤檔案。
7. **`stage-patch` 與 intent-to-add（`git add -N`）的檔案**：新檔案形式的 patch 在 index 已有同名項目時會失敗；前端不處理。
8. 合約允許 `status.files[].index/worktree` 用 `.`；前端也接受空白。
9. `graph` 不含 `total` 也可運作（以佔位列逐頁載入，mock 以 `MOCK_NO_TOTAL=1` 驗證）；同時給 `all=1` 與 `rev` 的語意未規定，前端不會同時送出。
10. 合約未說明 `unavailable` 時是否會帶 `Retry-After`；前端固定退避。

#### 4. 驗證證據（實測）

環境：Node 24.22、Vite 8.3.4、vitest 5.0.5、Playwright 1.64.1＋Chromium headless shell 156（無 GPU，軟體算圖）；mock 與瀏覽器在同一台機器。

- `cd web && npx tsc -p .` → 0 錯誤。`npx vitest run` → **57 個檔案通過（另有 1 個既有的跳過檔案），842 通過／66 跳過**；其中 `npx vitest run apps/git` → **6 個檔案、104 個測試全數通過、0 跳過**：`patch.test.ts`（22：合成案例＋**用真正的 git 驗證**：多 hunk 位移、只選新增／刪除、檔尾無換行（含相依選取）、新增檔案部分行、刪除檔案全選／部分、含空白與中文路徑、reverse 部分行、新增檔案與改名 reverse、改名＋修改部分 reverse）、`merge3.test.ts`、`diff.test.ts`（解析、字詞差異、並排、折疊、導覽、`addedFileDiff`）、`model.test.ts`（網址狀態、最近 repo、狀態分組、錯誤文字、`graphParams`、graph 邊的繪製模型與 `GraphStore` 分頁、`client` 的重試與 CSRF 標頭）、`jobs.test.ts`（任務追蹤、`SyncStore` 與 `git.sync` 事件）、`xss.test.ts`（假 DOM：`<img onerror>`／`<script>` 在 diff 行（inline／並排／字詞標示）、ref 標籤、按鈕、toast 中皆為文字；以及原始碼掃描：沒有 `innerHTML`／`outerHTML`／`insertAdjacentHTML`／`eval`／`new Function`／`document.write`／`srcdoc`／`javascript:`／inline style／inline on* 屬性，`index.html` 沒有 inline script／style）。
- `vite build`（輸出到 `scratch/dist-check`）成功；`git-*.js` **121 kB（gzip 42 kB）**。
- **瀏覽器 smoke（Playwright）**：`smoke`／`smoke2`／`smoke3` 同時對 Vite dev＋mock 與對「建置輸出＋Gateway 的 CSP 標頭」＋mock 各跑一次，結果相同；`smoke4`／`smoke5` 只對後者跑：
  - `smoke.mjs` **52/52**：XSS（commit 標題／訊息／檔名／diff 都是文字，`window.__xss` 未被設定）、檢視標籤 v1.0（橫幅、`rev=v1.0` 網址、檔案樹是該版本、文字檔行號、blame、圖片、PDF 下載連結、3 MB 大檔的上限訊息、v0.9→v1.1 比較、輸入縮寫 SHA 驗證與錯誤）、行級／區塊／取消暫存／無換行檔案／未追蹤檔案部分行／提交／discard 確認／stash、衝突解決（選 theirs、手動編輯結果、標記已解決、繼續合併）、新增同步（一次性 webhook 密鑰與各平台提示）→ 複製中→閒置→`git.sync` 事件 toast＋徽章→「開啟」進入檢視模式並看到新 commit→歷史、`unsafe_repo`（顯示 key／value／file／reason、隔離後可載入）、`not_a_repo`、鍵盤與對話框焦點。
  - `smoke2.mjs` **33/33**：一萬 commit 效能（見下）、fetch／push 進度列與結果 toast、clone 對話框完成後開啟新 repo、並排差異＋字詞標示、n／p／]／[ 鍵盤導覽、完整檔案上下文、差異截斷與二進位提示、dirty 檢出詢問、建立附註標籤、檢出標籤（detached）、hard reset 要輸入 `RESET`、內容搜尋／pickaxe、身分與憑證（密鑰不回顯、公鑰顯示）。
  - `smoke3.mjs` 2/2：`MOCK_UNAVAILABLE=5` 時顯示「服務啟動中」並自動重試（約 0.85–1.5 s 後載入）。`smoke4.mjs` 6/6：在**模擬殼層的 host 頁**（iframe＋postMessage，行為仿 `SdkHost`）內，App 以 SDK 訂閱 `job`／`git.sync` 並正確收到事件。`smoke5.mjs`：`MOCK_NO_TOTAL=1` 時捲到底逐頁載入到 10000。
  - 主控台：**沒有 JS 錯誤、沒有 CSP 違規**（只有 Chromium 對預期的 HTTP 4xx／409 的「Failed to load resource」記錄）。
- **一萬 commit 效能**（headless Chromium、mock 在本機）：從開啟到畫面顯示「10000 個 commit」**357–511 ms**（含 mock 即時計算 lane 約 130 ms；真實後端需自己達成 `<2 秒` 的驗收）；連續逐列捲動 600 幀的 `draw()` **平均 1.46–1.63 ms、最大 4.1–6.2 ms**；跳躍捲動（20 次跳到遠處，各 40 幀，含分頁載入）800 幀 **平均 1.50–1.58 ms、最大 6.5–18.1 ms**，rAF 間隔 p50 16.7 ms／p95 17.4 ms／最大 30.6–55.9 ms；真實滑鼠滾輪 2.5 秒（100 次）rAF 間隔 p50 16.6–16.7 ms／**p95 17.7 ms**／最大 18.4–19.4 ms（即維持 ~60 fps）。DOM 節點數固定（`.gscroll` 內只有 1 個 sizer）。
- 截圖在 `/home/triangle/pw-smoke/shots/`（不在 repo 內）；smoke 腳本在 `/home/triangle/pw-smoke/*.mjs`（需要自行安裝 Playwright 才能重跑；本次安裝已移除）。

#### 5. 已知缺口／未驗證（請勿當成已完成）

- **沒有對真正的 git-service／Gateway 驗證**：所有後端行為只對 mock 驗證，mock 是依合約寫的，可能與實作有出入（尤其是上面第 3 節的假設）。
- **沒有在真正的殼層內驗證嵌入**：只用模擬 host 頁驗證 SDK 事件路徑；`protocol.ts`／`events.ts` 的修改有單元測試，但 Gateway 尚未推送 `git.sync`；`services: ['git-service']` 的租約流程沿用殼層既有機制，未實測。Files App 的「在 Git 開啟」只通過型別檢查與既有測試，沒有在瀏覽器中點過。
- **`npm run build` 沒有直接寫入 `web/dist`**（見 D21F-12）；同一份設定在替代目錄建置成功。
- CSP 是用「與 `cmd/gateway/static.go` 相同的標頭字串」由測試用靜態伺服器提供，不是真正的 Gateway。
- mock 沒有實作 rebase（回 `git_failed`）；UI 的 rebase／續行／跳過路徑只有程式碼，沒有端到端驗證（merge 的衝突路徑、`continue`／`abort` 有驗證 merge）。cherry-pick／revert／reset（soft、mixed）也只在 mock 內做了簡化實作，沒有在 browser 測試中逐一點擊（hard reset 的確認流程有測）。
- 無障礙只做了鍵盤與焦點管理的實測（graph 方向鍵、對話框焦點進出與還原、分頁列方向鍵由程式碼處理），**沒有**跑 axe 或螢幕閱讀器；canvas 的 graph 以隱藏的 listbox 選項提供摘要，行為未用輔助技術驗證。
- 差異檢視：超過 3000 行的單一檔案預設不展開（需按「仍要顯示」）；沒有 minimap；字詞層級標示只做配對的刪除／新增行；「展開更多上下文」是重新請求更大的 `context`，不是就地展開。
- 未做：EDA 視覺化差異（加分項）、子模組操作（只列清單）、互動式 rebase、`.gitignore` 的非根目錄編輯（後端 `path` 參數已支援，UI 只編輯根目錄）。未追蹤檔案的刪除已有 UI 按鈕（後端 `discard` 以 `git clean` 實作並有測試）。clone 對話框的目的地沒有資料夾挑選按鈕（同步對話框有）。
- 截圖環境沒有 CJK／emoji 字型時會顯示方塊（我為了截圖暫時裝了小型 CJK 字型到使用者目錄，之後已移除）；這只影響截圖，不影響 App。
- 效能數字是 headless 軟體算圖＋本機 mock，不代表真實筆電與網路；`MOCK_DELAY` 預設 0。

## Phase 9：強化與發布（部署改以 Docker Compose）

| # | 決策 | 理由 |
|---|---|---|
| D9-1 | **以 Docker Compose 部署 Gateway 與 service-manager；服務生命週期仍由 service-manager 管理**（修訂 PLAN §5.1）。一個映像、兩個容器（`gateway`、`manager`），共用 bind-mount 的資料目錄；fs／job／sys／term／eda 在 manager 容器內以 `process` 驅動啟停。 | 使用者要求以 Compose 部署。Compose 不提供閒置自動停止、App 連動、引用計數與記憶體預算，所以不能取代 service-manager；原本擔心的 socket 與 UID 問題以「同一個資料目錄 + `user: WEBOS_UID`」解決，socket 在 `data/run/`。 |
| D9-2 | 容器一律非 root、`read_only`、`cap_drop: ALL`、`no-new-privileges`、記憶體上限、`/tmp` 為 64 MB tmpfs；**不掛 `docker.sock`**。大的暫存檔（EDA 專案暫存）本來就在 `data/tmp/`。 | PLAN §10 安全檢查清單。代價：`runtime: docker` 的服務（Freerouting、LibreOffice）在 Compose 部署下用不了（那兩者尚未實作）。 |
| D9-3 | 映像的最終基底可換（`RUNTIME_BASE`）：預設 `debian:bookworm-slim`；要 kicad-cli 就用 `kicad/kicad:10.0.8`（UID 1000、含 bash）。Go 二進位純靜態，與基底無關。 | kicad-cli 不能在容器內用 apt 輕易取得，直接以官方映像為基底最可靠；以建置參數選擇，避免所有人都背 3.5 GB。 |
| D9-4 | 新增 `gateway healthcheck`（探測自己的 `/healthz`）給 Compose 的健康檢查使用。 | 映像內沒有 curl／wget，不為了健康檢查多裝套件。manager 以 `depends_on: service_healthy` 等 Gateway 就緒。 |
| D9-5 | **信任代理由「布林＋loopback」擴充為 `trust_proxy_cidrs`**：只有直接連線的對端在清單（或 loopback）內才採用代理標頭；新增 `X-Forwarded-For`，由右往左略過受信任位址，取第一個不受信任者（最左側可偽造，不採用）。清單中的位址格式有誤時啟動失敗。 | Phase 8 驗收時記下的問題：經代理後所有人來源 IP 相同，登入失敗節流互相影響。Compose 下代理是另一個容器（非 loopback），所以需要網段清單；Caddy 以固定 IP `172.30.0.10` 讓清單可以只列一個位址。 |
| D9-6 | **備份由 `gateway backup`／`restore` 實作**：`*.db` 以 `VACUUM INTO` 取得一致快照（讀取連線，服務執行中可備份）；`data_dir` 與 `data_dir` 之外的 volume 根目錄以 tar.gz 封存；排除 `run/`、`.webos-cache/`、`tmp/`、`backups/`。還原只在服務停止時執行（偵測 service-manager socket），目標已有資料需 `-force`，並拒絕含 `..`、絕對路徑、符號連結、未知 volume、巢狀 db 路徑的封存。 | 單純複製 SQLite 檔案在寫入中會得到損壞的快照（WAL）；備份檔來自外部，還原必須當成不受信任的輸入處理。備份不加密（見 DEPLOY.md）。 |
| D9-7 | **任務紀錄保留期限 `jobs.retention`（預設 30 天，0＝永久）**：啟動時與每小時刪除「已結束且最後更新早於期限」的任務；佇列中或執行中的任務不會被刪。 | Phase 5 留下的「任務紀錄只增不減」缺口。 |
| D9-8 | 外掛服務的範本放在 `docs/templates/service/`（`main.go` 以 `//go:build ignore` 不參與建置），不放在 `services/` 底下。 | service-manager 會載入 `services/*/service.yaml`，範本放在那裡會被當成真的服務啟動。範本已實際複製、建置，並由 service-manager 啟動到 `ready` 驗證。 |
| D9-9 | 一鍵安裝是 `scripts/install.sh`（Compose 版）；原先的 `scripts/install-service.sh` 與 `deploy/systemd/` 保留為不使用容器時的替代方案，兩者不可同時執行。 | 使用者仍可能在沒有 Docker 的環境部署；兩者共用同一份程式與設定。 |

## Phase 3A / 10（後端）與 App 啟動流程

| # | 決策 | 理由 / 如何回復 |
|---|---|---|
| D3A-1 | service-manager 與服務之間：manager 以 `process` 驅動啟動服務，健康檢查依 manifest：`grpc`（grpc.health.v1）或 `socket`（只確認可連線）。既有的 fs／job／sys／term 沒有實作 health 服務，manifest 用 `health: socket`；eda-service 用 `grpc`。 | 不必改動 Phase 4–6 的服務就能被管理。要改成 grpc 時，在服務註冊 `grpc_health_v1` 並改 manifest。 |
| D3A-2 | manifest 變數只有 `${BIN_DIR}`、`${SOCKET_DIR}`、`${DATA_DIR}`；`exec` 必須在 `bin_dir` 之下、`socket` 必須在 socket 目錄之下、docker 掛載必須在資料目錄之下，路徑一律拒絕 `..`、相對路徑與未定義變數；manifest 欄位嚴格解碼（未知欄位＝錯誤），`privileged`／`cap_add`／host network／未以 digest 固定的映像一律拒絕。 | PLAN §5.4。規則集中在 `internal/svcmgr/manifest.go`，有惡意 manifest 測試。 |
| D3A-3 | manifest 目錄（`svcmgr.services_dir`）啟動時檢查：解析符號連結後不在、也不包含任何 VFS volume；擁有者為 root 或目前使用者；其他人不可寫（root 擁有時群組也不可寫）。service-manager socket 以 SO_PEERCRED 只接受 root 與目前使用者。 | 防止使用者經 VFS 改 manifest 而取得執行任意程式的能力。 |
| D3A-4 | ~~目前只實作 `process` 驅動；其餘驅動啟動時回「尚未支援」，資源上限以 RSS 取樣強制。~~ 已由 DR-10～DR-13 取代（2026-12-04）。 | Phase 3A 的最小可用版；其餘驅動等需要時再補（第一個需要的是 Phase 16 的 Freerouting）。 |
| D3A-5 | 記憶體預算：`svcmgr.memory_budget_mb`（預設 1536，0＝不限制）。啟動前以「manifest 預估與實測較大者」加總；不足時依 LRU 先停閒置的 on_demand 服務（有 lease 或被依賴者使用的不會被停）；仍不足回 `ResourceExhausted`，Gateway 轉成「記憶體不足，請關閉其他 App」（HTTP 429）。 | 預估值以 RPi 實測校正（fs 16、job 20、sys 16、term 16、eda 64 MB）。 |
| D3A-6 | 失敗處理：非預期結束依 `restart.policy`（預設 on_failure）以指數退避重啟；連續失敗超過 `max_retries` 進入需要人工處理的 `failed`；穩定執行 30 秒後失敗計數歸零。只有「仍被需要」的服務才會自動重啟（always、或有 lease／依賴者的 on_demand）。手動 `Start` 會清除失敗計數。 | 避免閒置的服務因為崩潰又被拉起。 |
| D3A-7 | lease：Gateway 為瀏覽器的 lease id 加上 `web:<user>:` 前綴，使用者之間不會互相釋放；預設 TTL 30 秒（上限 10 分鐘），前端每 10 秒心跳，心跳遇到 404（manager 重啟遺失租約）會自動重新 acquire。頁面關閉時以 `fetch keepalive` 釋放。 | 瀏覽器當掉時最多 30 秒後服務開始閒置倒數。 |
| D3A-8 | 一般使用者只看得到宣告了 `used_by_apps` 的服務，且只有 id／名稱／狀態；PID、記憶體、CPU、lease 數、錯誤訊息、預算只給 admin。`service.state` WebSocket 事件套用同樣的過濾。Gateway 的 `/api/services/*` 對不可見與不存在一律回 404。 | 不洩漏內部資訊（最小揭露）。 |
| D10-1 | eda-service 的 kicad-cli 只在暫存目錄（`<data_dir>/tmp/eda/job-*`）中執行：先把輸入檔所在目錄經 VFS（含權限檢查）複製過去（不複製隱藏目錄、`*-export` 目錄與符號連結；檔案數與總量有上限 `eda.max_project_mb`，預設 256），結果再經 VFS 寫回。kicad-cli 的環境變數只有 PATH／HOME／LANG／TMPDIR，取消時對行程群組送 SIGTERM。錯誤訊息把暫存路徑換成 `.`。 | 所有路徑操作都經 VFS（規則 4）；kicad-cli 不接觸 VFS 實體路徑。 |
| D10-2 | 匯出結果放在 `<輸入所在目錄>/<檔名>-export/`（可用 `output_dir` 指定）；原理圖與電路板的 PDF／SVG 加 `-sch`／`-pcb` 後綴，避免同名衝突。Gerber 另外打包成 `<檔名>-gerber.zip`。種類：原理圖 pdf／svg／bom／netlist／erc；電路板 gerber（含鑽孔）／pdf／svg／drc；`all` 為該類型的全部。DRC／ERC 以 JSON 報告並回報違規數。 | 與 PLAN Phase 10 一致。 |
| D10-3 | `eda.export` 是 job-service 的任務類型：任務執行期間持有 eda-service 的 lease（含心跳與遺失後重取），串流轉發進度，取消任務即取消 RPC 並終止 kicad-cli。Gateway 提交 `eda.*` 任務時，以工作階段的群組覆寫 `params.groups`（使用者提供的值一律捨棄），job-service 才能以完整身分呼叫 eda-service 通過 VFS 權限檢查。 | 任務在 job-service 內非同步執行，沒有瀏覽器的 session。 |
| D10-4 | `kicad-cli` 的來源：正式環境用系統套件；開發機沒有時可用 `scripts/kicad-cli-docker.sh`（官方映像 `kicad/kicad:10.0.8`，`--network none --cap-drop ALL`）。`eda.kicad_cli` 設定可含固定參數。KiCad 為 GPL-3.0，只當外部程式使用。檔案格式版本沿用 KiCad 10。 | PLAN §6：`kicad-cli` 只當外部工具。 |
| D10-5 | KiCanvas 以預建 bundle 原樣放在 `web/public/vendor/kicanvas/`（npm 上沒有此套件；MIT，授權檔同目錄）。它以 `custom_resolver` 載入檔案，我們的 resolver 只接受專案資料夾內的相對名稱（拒絕 `..`、反斜線與空名稱——子圖頁路徑來自檔案內容，不可信）。新增 `GET /api/fs/files/<volume>/<path...>`（同 download 的權限、Range 與安全標頭，檔名是 URL 最後一段），因為 KiCanvas 依 URL 檔名判斷類型。 | 見 LICENSES.md。 |
| D10-6 | CSP：`script-src` 加 `'wasm-unsafe-eval'`（只允許編譯 WebAssembly，不允許 eval，Clipper2 需要）。KiCad 檢視器頁面（`apps/kicad/`）另外放寬 `style-src 'unsafe-inline'`（KiCanvas 用 style 屬性設定畫布尺寸，不放寬畫布為 0×0），不影響 script-src，其他頁面維持嚴格。KiCanvas 內建的 Google Fonts 連結被 CSP 擋下（前端不直連第三方），圖示字型改用本機子集。 | 在瀏覽器實測確認需要。要收緊時可改用 nonce 或 fork KiCanvas。 |
| DR-1 | App manifest 新增 `services: string[]`：開啟視窗時殼層先對這些服務 `acquire` 並顯示「啟動中」（依 `service.state` 更新文字），就緒後才載入 iframe；失敗時顯示可理解的訊息與「重試」；關閉視窗釋放租約（R6）。 | 前端啟動流程與 service-manager 的 lease 連動。 |
| DR-2 | 舊的每服務一個 systemd unit（fs／job／sys／term）移除，改為 `webos-manager.service`（After／Requires gateway，停止時由 manager 反向依賴順序停止所有服務）；`install-service.sh` 會先移除舊 unit 並驗證 manifest。`scripts/dev-run.sh` 同樣改成只啟動 gateway 與 service-manager。 | 「不要兩套並存」（CHANGES R2）。 |
| DR-3 | ~~sys-service 與 term-service 的 manifest 暫為 `always`~~（已由 DR-4、DR-5 取代）。 | — |
| DR-4 | R3：Gateway 對 fs／job／sys／term／git 不再以固定 socket 直連，全部經 `ServiceClient.Lazy(id)`：每次呼叫前 `Ensure`（on-demand 服務會被啟動並等到 ready），socket 路徑由 manager 依 manifest 回報。成功 Ensure 後 2 秒內的呼叫不再重複 Ensure（減少每個檔案操作多一次本機 RPC）；服務在這 2 秒內停止時呼叫回 `Unavailable`，下一次呼叫再啟動它。唯一寫死的 socket 是 service-manager 自己（啟動入口）與 Gateway 的 registry socket。 | CHANGES R3。要停用快取時把 `svcmgr.ensureFresh` 設為 0。 |
| DR-5 | R5：sys／term 改為 `on_demand`（idle 5m／10m）。「使用中」由服務自己回報：`svcmgr.UsageReporter` 以 gRPC 串流攔截器計算進行中的串流 RPC（pty session、Watch；不含 health），計數 > 0 時對自己持有 lease `self:<id>`（心跳 15 秒、TTL 60 秒、manager 重啟時重新取得），歸零時釋放，閒置倒數從此開始。選擇讓服務自己回報（而非 Gateway 代持）：Gateway 當掉或重連時不會誤報，也適用任何呼叫端。 | CHANGES R5、PLAN §5「服務內部的長連線也要算作使用中」。 |
| DR-6 | 桌面右下角的 CPU／RAM 一直透過 WebSocket 訂閱 sys 的 Watch，所以只要有人開著桌面，sys-service 就算使用中；所有桌面都關閉後經過 5 分鐘才停止。要讓它更常停止，需改成只在系統監控／關於 App 開啟時才訂閱（WebSocket 目前只推送、不接受訂閱訊息）。term-service 只給 admin，不設 `used_by_apps`（一般使用者無法 acquire 它）；終端機 App 宣告 `services: ['term-service']`，開啟時顯示啟動畫面。 | 保留現有的系統匣顯示。 |
| DR-7 | R4：任務類型可用 `jobs.WithServices(mgr, []服務, logger, handler)` 宣告依賴的服務；執行期間對每個服務持有 lease `job:<任務>:<服務>`（`svcmgr.LeaseHolder`：取得、心跳、遺失時重新取得、結束／失敗／取消時釋放）。任一服務取得失敗時任務失敗，已取得的 lease 會被釋放。`eda.export` 改用同一個 `LeaseHolder`（lease id 不變：`job:<任務>`）。 | CHANGES R4「任務執行期間對相關服務持有 lease」的通用版。 |
| DR-8 | R7 服務管理員 App（`apps/services`，僅 admin）：服務列表（狀態、PID、依賴、記憶體實測／預估、CPU、租約、重啟次數、閒置倒數、最後錯誤）、記憶體預算使用量、手動啟動／停止／重新啟動、切換 `start_mode`、修改閒置逾時、日誌（service-manager 記錄的子行程輸出，最近 300 行）。資料每 2 秒輪詢 `GET /api/services`（分頁隱藏時暫停），不擴充 WebSocket 給 App 的主題。Gateway 新增 `POST /api/services/{id}/start|stop|restart`、`PUT /api/services/{id}/policy`、`GET /api/services/{id}/logs`，全部 `requireAdmin`，每次操作記錄稽核日誌。停止或把 fs／job 改為非常駐前顯示警告；停止有租約的服務時提示會中斷的數量。一般使用者直接開網址只看到「只有管理員可以使用」。 | CHANGES R7。 |
| DR-9 | `SetPolicy` 的覆寫（`start_mode`、`idle_timeout`）保存到 `<data_dir>/svcmgr/policy.json`（0600、原子寫入），service-manager 啟動時套用；manifest 目錄維持唯讀不被改寫。保存目錄套用與 manifest 目錄相同的信任檢查（不在任何 VFS volume 內、只有 root／目前使用者可寫），不通過時覆寫只在記憶體中生效並記錄警告。檔案中無效的項目（未知服務、非法值）略過，壞掉的檔案不會讓 manager 無法啟動。要回到 manifest 的設定：刪除該檔或其中的項目後重啟 service-manager。 | 管理員在 App 改的設定重啟後仍有效；使用者無法經檔案管理員修改。 |
| DR-10 | R2 `process` 驅動的資源上限：`svcmgr.resource_limits`＝`auto`（預設）／`scope`／`rss`。`auto` 第一次啟動時以 `systemd-run [--user] --scope -p MemoryMax=64M -- true` 偵測，可用就把服務包在 transient scope（`webos-<id>-<ns>`，`MemoryMax`＝`memory_limit_mb`、`MemorySwapMax=0`、`CPUQuota`＝`cpu_limit`×100%，`--collect`），由 kernel cgroup 強制；不可用時退回 RSS 取樣（舊行為）。`scope` 不可用時啟動失敗；`rss` 一律不用 scope。實際採用的方式寫進該服務的日誌第一行。systemd-run 註冊 scope 後直接 exec 服務，PID 不變；非 root 時需要 `XDG_RUNTIME_DIR`／`DBUS_SESSION_BUS_ADDRESS`，只把這兩個變數額外傳給 systemd-run（服務本身的環境仍只有 manifest 的 env）。 | 硬上限由 kernel 執行，不會在兩次取樣之間超用；OOM 時服務被 SIGKILL，記為失敗並依重啟策略處理。Compose 容器內沒有 systemd，`auto` 自然退回 RSS。 |
| DR-11 | R2 `docker` 驅動：直接以 HTTP 呼叫 Docker Engine API（`svcmgr.docker_socket`，預設 `/var/run/docker.sock`），不引入 Docker SDK。容器固定加固：`NetworkMode=none`、`CapDrop=ALL`、`no-new-privileges`、唯讀 rootfs、`/tmp` tmpfs、`PidsLimit=512`、`Init`、非 root 使用者（manifest `user` 必須是非 0 的 `uid[:gid]`，未設定時用 manager 自己的 uid:gid）；`Memory`／`MemorySwap`＝`memory_limit_mb`、`NanoCpus`＝`cpu_limit`。映像必須以 digest 固定，本機沒有時自動 pull。socket 必須放在 `${SOCKET_DIR}/<id>/`，只把這個目錄掛到容器的 `/run/webos`（環境變數 `WEBOS_SERVICE_SOCKET` 指出路徑），容器看不到其他服務的 socket；`mounts` 只能在 `${DATA_DIR}` 之下。容器名 `webos-svc-<id>`，啟動前移除同名殘留；先開 `wait?condition=next-exit` 再 start，結束碼與 OOMKilled 會帶進錯誤；日誌即時跟隨（解多工）；停止用 `stop?t=` 再移除。 | 存取 docker.sock 等同主機 root，所以只由 manager 持有，且容器權限壓到最小。注意：路徑是在 Docker 主機上解析的，manager 若自己在容器裡，`${SOCKET_DIR}`／`${DATA_DIR}` 必須與主機路徑相同（預設 Compose 部署不掛 docker.sock，見 DEPLOY §7）。 |
| DR-12 | R2 `remote` 驅動：manifest `url` 為 `unix:///絕對路徑`、`https://host[:port]`（TLS 1.2+，系統 CA）或只限 loopback 的 `http://127.0.0.1:port`／`http://[::1]:port`；不允許帳密、query、fragment、`socket` 欄位與 exec／image／args／mounts；非 unix 位址不能用 `health: socket`。「啟動」只開始追蹤，ready 由一般的 gRPC 健康檢查判斷；追蹤期間每 5s 檢查一次，連續 3 次失敗（服務曾經健康，或已超過 start_timeout）視為結束，交給重啟策略（重試＝重新追蹤）；「停止」只停止追蹤。remote 服務不佔本機記憶體預算，也沒有 PID／資源統計。 | 讓 GPU 主機或其他機器上的服務以同一套 lease／狀態模型使用；不提供明文跨主機 http，避免 SSRF 與竊聽。 |
| DR-13 | R2 `systemd` 驅動：`exec` 為既有的 unit 名稱（`*.service`），manager 只啟停、不安裝 unit。非 root 時用 `systemctl --user`。啟動前檢查 `LoadState=loaded`，以 `set-property --runtime` 套用 `MemoryMax`／`MemorySwapMax=0`／`CPUQuota`，移除殘留 socket 後 `start`；每秒輪詢 `ActiveState`（inactive＝正常結束，failed＝失敗並帶 `Result`）；停止用 `systemctl stop`（失敗時 `kill -s SIGKILL`）；日誌讀 `journalctl -u <unit> --since <本次啟動>`；統計用 `MemoryCurrent`／`CPUUsageNSec`。不允許 image／url／args／mounts／network。 | 適合需要特殊權限、由系統管理員自行安裝的服務；`--runtime` 的屬性重開機即消失，不改動 unit 檔。 |

## Phase 11A：PDF 檢視器

| # | 決策 | 理由 / 如何回復 |
|---|---|---|
| D11A-1 | 引擎用 pdf.js（pdfjs-dist，Apache-2.0），版面、捲動、搜尋、大綱、縮圖自己做（不用 pdf.js 的 `PDFViewer`／`pdf_viewer.mjs`）；只引入它的 `pdf_viewer.css`（文字層樣式）。 | `PDFViewer` 假設自己管理整個頁面與全域事件，不適合放在我們的 App 殼裡；自己做可控制記憶體（離開視野即釋放畫布）與 CSP。 |
| D11A-2 | CSP 不需放寬：worker 以 `?url` 由同源提供，`isEvalSupported: false`，字型／CMap／ICC／WASM 由 `/vendor/pdfjs/` 同源提供（`wasm-unsafe-eval` 已因 Clipper2 存在）；文字層與連結層只用 CSSOM 設定樣式。已在瀏覽器實測：沒有 CSP 違規（只有 pdf.js 自己的一則 `Indexing all PDF objects` 警告，來自刻意缺少 xref 的壞檔測試）。 | 比 KiCad 檢視器更嚴格：這個頁面維持嚴格的 `style-src 'self'`。 |
| D11A-3 | pdf.js 的資料檔（約 4 MB）不放進版本控制：`scripts/copy-pdfjs.mjs` 在 `predev`／`prebuild` 從 `node_modules/pdfjs-dist` 複製到 `web/public/vendor/pdfjs/`（`.gitignore` 已列入）。`make web` 以 `npm ci && npm run build` 建置，會自動執行。 | 版本跟 `package.json` 鎖定的 pdfjs-dist 一致，不會出現資料檔與引擎版本不合。 |
| D11A-4 | 載入前先以 `Range: bytes=0-1023` 讀開頭，確認有 `%PDF-`（也能分辨 401／403／404），再交給 pdf.js 以 Range 串流開啟（`disableAutoFetch`、256 KB 分塊）；大檔不整個讀入記憶體。 | 比 pdf.js 的錯誤訊息更清楚；也避免把 HTML 錯誤頁當成 PDF 解析。 |
| D11A-5 | 記憶體：只保留可見頁面前後各 2 頁的畫布；其餘釋放並 `page.cleanup()`；畫布像素上限 16 M（超過就降低輸出解析度）；繪製併發 2；縮圖也是進入視野才畫、離開即釋放。繪製時先畫到新畫布再替換，縮放不閃白。 | 120 頁的測試檔從頭捲到尾，同時存在的畫布最多 4 個。 |
| D11A-6 | 頁面尺寸：先用第一頁的尺寸排版，背景（每 20 頁讓出一次事件迴圈）掃描其餘頁面實際尺寸，變動時以目前頁面為錨點重排，畫面不跳動。縮放只有一個倍率（符合寬度／符合頁面以目前頁面為準），所以含橫向頁面的文件在符合寬度時會有水平捲軸（與 pdf.js 預設行為相同）。 | 簡單且可預期。 |
| D11A-7 | 搜尋：每頁文字項目串成字串，不分大小寫（逐字元轉小寫，長度改變的字元保留原樣，確保索引與原文一一對應）；命中標示用 CSS Custom Highlight API（`::highlight(pdf-find)`），不改文字層的 DOM。目前只支援 Chromium 系／新版 Safari／Firefox（有這個 API 的瀏覽器）；沒有時仍可搜尋與跳頁，只是沒有標示。 | 不增加依賴；標示不影響選取與複製。 |
| D11A-8 | 連結：內部連結（dest）跳頁；外部連結只允許 `http`／`https`／`mailto`，開啟前要使用者確認並以 `noopener,noreferrer` 開新分頁；`javascript:`、`data:`、`file:` 等一律阻擋並顯示訊息。PDF 內的 JavaScript 不執行（`enableScripting: false`）。表單與註解（連結以外）目前不顯示。 | 惡意 PDF 不能藉連結執行指令或導向本機檔案。 |
| D11A-9 | 密碼保護的 PDF 以自己的表單輸入（取消即中止載入）；密碼只存在記憶體，傳給 pdf.js 的 worker 解密。 | — |
| D11A-10 | 「列印」從計畫中移除：App 在 iframe 內，`window.print()` 會印出檢視器本身而不是 PDF；要做就得另外渲染列印用的頁面，留待日後需要時再做（可用下載後以系統列印）。 | 誠實的範圍。 |

## Phase 14（3D 引擎：`@webos/model3d`）

| # | 決策 | 理由 / 如何回復 |
|---|---|---|
| D14M-1 | STEP 引擎用 `occt-import-js` 0.0.23（OpenCascade WASM，LGPL-2.1，使用者已核准）。第一次轉 STEP 時才在 Worker 內動態 `import()`；.wasm 由 Worker 以 `fetch` 取得同源的雜湊檔後用 `wasmBinary` 傳入。 | PLAN §6-6 指定。懶載入避免 7.6 MB 的 WASM 拖慢一般頁面；自己 `fetch` 再傳 `wasmBinary` 可避開 Emscripten 在 module worker 內的環境偵測（`importScripts` 不存在）與路徑推測。LGPL 遵循方式見 `licenses-fragments/phase14-model3d.md`。 |
| D14M-2 | CSP：不開 `'unsafe-eval'`。occt glue 的 embind 在兩處呼叫 `Function(...)`；以 Vite 外掛（`vite-plugin.ts`）在建置時改為等價的閉包版本，找不到預期片段或輸出仍含 eval 時**建置失敗**。 | 仿 `geom/vite-plugin.ts` 對 clipper2 的做法。測試在「禁止 eval 的 vm context」實際執行修補後的 glue，結果與原版逐位元一致，並確認未修補版本會丟 `EvalError`。若上游日後移除 eval，把外掛拿掉即可。 |
| D14M-3 | Worker 輸出格式設為 ES（外掛的 `config()` 設定 `worker.format='es'` 與 `worker.plugins`）。 | Worker 內有動態 import（懶載入 occt），IIFE 格式不支援 code-splitting；Vite 的 Worker 建置不會沿用主要外掛，必須另外指定。已驗證既有 `gl-demo` Worker 仍可建置。 |
| D14M-4 | 轉檔用 `@webos/worker` 的 `WorkerPool`，預設 1 個 Worker；取消＝立刻讓 Promise 以 `AbortError` 結束，Worker 在 250 ms 內沒確認（STEP 同步讀取中不可能確認）就被終止並汰換。STEP 超過 16 MB 轉完、或發生 WASM 錯誤後，Worker 丟掉 WASM 實例。 | `ReadStepFile` 是不可中斷的同步呼叫，終止 Worker 是唯一能取消的方式（同時釋放 WASM 記憶體）。每個 STEP Worker 的 WASM 堆積可達數百 MB～2 GiB（RPi 級裝置不宜平行），所以預設 1。WASM 堆積只增不減，故大檔後重載。 |
| D14M-5 | 中介格式 `Model3D`（mesh＋節點樹＋每個 mesh 一個材質）；GLB 由自寫的 `writeGlb` 產生，並附自寫的 `validateGlb`。 | 規格要求不加 GLB 寫入依賴。驗證器同時在單元測試（結構）與瀏覽器（GLTFLoader 重新解析）使用。 |
| D14M-6 | GLB 單位一律 mm、**Z 向上、不做軸向轉換**（`asset.extras.webos = {units:'mm', upAxis:'Z'}`）；STEP 與 WRL 都是這樣。 | KiCad 的 3D 座標與模型變換都在 Z-up/mm 下定義，轉成 glTF 預設的 Y-up 只會讓之後的疊合（焊盤、offset/rotate）多一層換算。代價：通用 glTF 檢視器會看到模型躺著；本套件檢視器認得。 |
| D14M-7 | 顏色：occt-import-js 回傳線性 RGB（實測 STEP 的 0.5 → 0.214），直接作為 `baseColorFactor`；WRL 的 `diffuseColor` 視為 sRGB 轉線性。STEP 依「面顏色」把一個 mesh 拆成多個同色 mesh。 | 讓顯示結果與 STEP／WRL 原本的顏色一致。occt 的顏色是逐面的，不拆就只能整體用單一色。材質名稱＝`#rrggbb`（STEP）或 DEF 名（WRL），供 `overrideMaterials` 比對。 |
| D14M-8 | WRL 單位預設 ×2.54（`unitScale`）；WRL 預設「同節點下同材質 mesh 合併」（`merge:'material'`），STEP 預設不合併。 | KiCad 的 `.wrl` 以 0.1 inch 為單位；以真實檔案實測 WRL 與同名 STEP 的邊界框完全一致。KiCad 的 WRL 每個 Shape 一個 mesh（LQFP-48：764 個），合併後 3 個，draw call 與 GLB 大小（760→248 KB）大減；Phase 18 板上有數百個元件，不合併不可行。 |
| D14M-9 | WRL 解析器視輸入為不可信：位元組／深度／節點數（含 USE 展開）／三角形數／單面頂點數上限；任何格式錯誤只丟 `WrlError`；PROTO／ROUTE／Script／Inline 略過並回報 warning。 | PLAN §11「所有解析器做模糊測試」。DEF/USE 指數展開炸彈（2^40）會在節點上限處被切斷，測試要求 < 5 s。 |
| D14M-10 | 快取鍵＝`sha256(來源).<kind>.<sha256(轉換器版本\|選項)[:12]>.glb`；儲存層是介面（`CacheStorage`），內建記憶體（LRU）與 VFS 轉接（`.webos-cache/…`）。同鍵併發共用一次轉換，全部呼叫端都取消才中止。命中時驗證 GLB 檔頭，損毀就重轉；儲存失敗只通知 `onError`。 | 內容雜湊讓「同檔不同路徑」也命中；轉換器版本／選項進鍵，升級或改品質時舊快取自然失效。VFS 轉接的 `put` 複製資料，因為 SDK 的 `fs.write` 會轉移（detach）buffer。 |
| D14M-11 | 偵測 OpenCascade 的靜默失敗：回傳 `success` 但全部 mesh 沒有三角形時丟 `StepError`（指出 2 GiB WASM 記憶體上限）；部分 mesh 為空時回報 warning。**不**自行重編 occt-import-js。 | 實測合成的密集 STEP：10 MB 可轉，32 MB 時 WASM 堆積撐到 2 GiB（`HEAPU8.length`）後 OpenCascade 不報錯、只回傳空 mesh。自行重編＝修改過的 LGPL 二進位，且需要 Emscripten 工具鏈；列為已知缺口，留給需要時再決定（或改走後端轉檔容器）。 |
| D14M-12 | 檢視器：three 具名匯入（tree-shaking）；`GLTFLoader.parse(ArrayBuffer)`（不經網路，不用 blob:）；Z-up 相機；按需繪製（rAF 排程）；樣式只用 CSSOM 屬性賦值，不產生 `<style>`／style 屬性字串。 | Gateway CSP 是 `style-src 'self'`／`connect-src 'self'`。已在帶 webCSP 標頭的伺服器上驗證 0 筆 CSP 違規、0 筆 console 錯誤。 |
| D14M-13 | 剖面用材質層級的 clipping plane（只作用於模型；疊加物件與輔助物件不受影響），不做封口；被切掉的部分不能被 pick／量測選到（自己用同一個平面過濾射線命中）。量測＝兩點距離，吸附頂點優先、其次邊、否則面（10 px 門檻，純數學版本 `snapToTriangle` 有單元測試）。 | 封口需要模板緩衝或布林運算，列為已知缺口；全域 `renderer.clippingPlanes` 會連格線與座標軸一起切掉，不好用。 |
| D14M-14 | KiCad 模型變換：`M = T(offset)·Rz(−rz)·Ry(−ry)·Rx(−rx)·S(scale)`（度、mm；X 右 Y 上 Z 上）。純數學版本 `kicadModelMatrix`；`Viewer3D.setTransform` 直接使用。 | 依 KiCad 3D 檢視器的公開行為重新實作（不複製其程式碼）。**尚未與真 KiCad 比對**：Phase 14 驗收（QFN-48 位置一致）時請實測 offset 的 Y 與旋轉的正負號，有出入只改 `math.ts` 的這一個函式。 |
| D14M-15 | `addOverlay(obj)` 預設由檢視器擁有（移除／dispose 時釋放幾何與材質），`{dispose:false}` 可改由呼叫端管理；overlay 在世界座標，不隨 `setTransform` 移動。 | 疊合校正的流程是「焊盤固定、模型移動」。擁有權明確才能保證 `dispose()` 後沒有洩漏（瀏覽器實測 30 次載入／清除後 `renderer.info.memory` 回到基準，dispose 後 canvas 監聽器歸零）。 |
| D14M-16 | 不修改 `web/vite.config.ts`、`web/src`、`web/apps`；示範頁放在 `packages/model3d/demo/`（自帶 `vite.config.ts`），瀏覽器驗證腳本 `demo/e2e.mjs` 需另外安裝 playwright（不是專案依賴）。主工程師只需在 `plugins` 加 `model3d()`。 | 依任務範圍。細節見 `web/packages/model3d/README.md`。 |

## Phase 12：eda-core（格式與資料模型）

套件：`web/packages/eda-core`（別名 `@webos/eda-core`，使用說明見該目錄的 README.md）。

### 設計決策

| # | 決策 | 理由 / 如何回復 |
|---|---|---|
| D12-1 | **鎖定 KiCad 10.0 的格式版本**：`.kicad_sch` 20260306、`.kicad_sym` 20251024、`.kicad_mod`／`.kicad_pcb` 20260206、產生器 `10.0`、網表版本 `E`、lib table 版本 7（`model/base.ts` 的 `FORMAT`）。新建文件寫這些版本；讀舊版本的檔案**不改寫版本**（除非明確呼叫升級），沒有已知的升級轉換就逐字保留。 | PLAN §6-5。版本值取自 KiCad 10.0.8 映像的官方語料（demos 內同時有 20231120 到 20260306 各種版本，見下）。升級到新大版本時只需改 `FORMAT` 並重跑 corpus 與 oracle。 |
| D12-2 | **S-expression 樹是唯一的真相**：解析成 `SList`／`Sym`／數字／字串／`Blob` 的樹，型別化文件類別只提供讀取、建立、修改函式，不建立另一份平行的資料結構。 | 未知欄位與順序自動保留（驗收要求），也不會有「樹與模型不同步」的問題。代價：編輯器要透過函式存取欄位而不是直接改物件；`extract*` 提供唯讀的衍生結構供渲染使用。 |
| D12-3 | **數字保留原始文字**（`1.270`、`-0`、`1e-3`）；只有被修改的數字才重新格式化（最多 6 位小數、去除浮點雜訊）。字串跳脫與 KiCad 相同（`\"`、`\\`、`\n`）。`|…|` 區塊（嵌入檔案）保留並以 76 欄重新換行。 | 沒動過的檔案重新序列化後與原檔相同，git diff 乾淨。 |
| D12-4 | **解析器是迭代式**，有深度上限與長度上限（可設定），任何畸形輸入（截斷、括號不平衡、極深巢狀、1 MB 單一字串）只丟型別化的 `ParseError`（含行列），不遞迴、沒有可能造成災難性回溯的正規表示式。`(pts (xy …))` 以緊湊的 `Float64Array` 儲存並延遲展開。 | 使用者上傳的檔案不可信；大型電路板的解析速度與記憶體。 |
| D12-5 | **序列化的排版貼近 KiCad 10**：tab 縮排、每個子清單一行、只含原子的短清單（`(at 1 2 0)`、`(size 1.27 1.27)`、`(xy 1 2)`）寫在同一行、舊排版中接在子清單之後的旗標原子保持同一行、沒有結尾換行的來源也沒有。 | 官方語料位元組一致率見下表，其餘為「token 樹相同」。 |
| D12-6 | **`.kicad_pro` 用自己的 JSON 讀寫**（保留鍵序、未知鍵、數字原文，輸出格式與 KiCad 相同：2 空格縮排）；物件用 `Map`，拒絕 `__proto__`／`constructor`／`prototype` 鍵。 | 防原型污染；往返逐位元組一致。 |
| D12-7 | **編輯用 `EdaEditor`**：每個操作（插入、刪除、移動、旋轉、鏡射、設欄位、複製…）是實作 `do`／`undo` 的命令，可放進 `@webos/cmd` 的 `History`，交易（transaction）可以一次復原。移動／旋轉的座標變換處理 `at`、`start`／`end`、`pts`，並正確處理符號庫（Y 向上）與原理圖／PCB（Y 向下）的符號差異與封裝子元素的絕對角度。 | Phase 13–15 的編輯器直接使用。 |
| D12-8 | **重運算用 Worker**：`worker.ts`（`@webos/worker` 的 `defineWorker`）提供 `eda.parse`／`eda.serialize`／`eda.board`／`eda.schConnectivity`／`eda.roundtrip` 任務；樹以緊湊的二進位格式（`encodeTree`／`decodeTree`，`Uint32Array`＋`Float64Array` 等 Transferable）傳回主執行緒，避免結構化複製大型物件圖。主執行緒的 `EdaWorker` 客戶端預設 1 個 Worker。 | 規則 8：重運算不放主執行緒；結構化複製 70 MB 檔案的物件圖太慢。 |
| D12-9 | **腳位名稱 `~` 的意義隨檔案格式版本而變**（以 `kicad-cli` 10.0.8 二分法實測）：版本 **≥ 20250318** 的檔案，`~` 是一般名稱（`Net-(R1-~-Pad1)`、`unconnected-(R1-~-Pad1)`）；**更舊**的檔案讀入時 `~` 視為沒有名稱（`Net-(R1-Pad1)`）。我們在讀入每個 `.kicad_sch` 檔的腳位時依該檔版本正規化（`TILDE_NAME_FORMAT_VERSION`）。 | 這個規則是從 33 個與 kicad-cli 不一致的網路名稱倒推出來的：先以為是「孤立腳位／一般網路」的差異，後來發現是版本——用同一份合成檔只改 `(version …)` 就能切換，二分法的邊界是 20250316 去掉、20250318 保留。 |
| D12-10 | **原理圖連通性以 `kicad-cli sch export netlist` 為 oracle**，比對的是「腳位集合」與「網路名稱」；測試的比對在 `oracle.test.ts`，語料全專案比對用 `tools/netcmp-all.sh`。 | PLAN §6-4：kicad-cli 只當對照基準，不是執行期依賴。 |
| D12-11 | 腳位位置、符號的旋轉與鏡射、多單元、body style（de Morgan）、階層式圖紙（同一個子圖紙檔可被多個實例重複使用，每個實例用自己的 `(instances …)` 路徑取得參考編號）、匯流排與群組別名展開、全域／本地／階層標籤、電源符號與隱藏的電源腳位（隱含的全域網路）、no-connect、junction 的規則都實作在 `connectivity/schematic.ts`；名稱優先序與同優先序時的取名（逐字元最小者）依 kicad-cli 實測。 | — |
| D12-12 | **PCB 連通性**：焊盤形狀（圓、矩形、橢圓、圓角矩形、梯形、自訂多邊形）、走線段與圓弧、過孔（含盲埋孔的層範圍）、銅區的填充多邊形、板上帶 net 的銅層圖形（`gr_*`），依層與 net 以並查集（union-find）建銅箔島；**銅區的每一塊填充多邊形各自是一個銅箔島**（不是整塊銅區或整層），與焊盤／走線只看銅箔形狀是否重疊；飛線的節點是同 net 的島（含沒有焊盤、只有走線或過孔的島；但不含只由單一塊填充構成的銅區孤島，與 KiCad 相同），以最小生成樹連接，端點記錄項目 uuid 以便逐條比對。接觸容差預設 0.001 mm。與 `kicad-cli pcb drc` 的 `unconnected_items` 比對（見下）。 | Phase 15 的即時飛線與 DRC 的「未連接」檢查使用。 |

### 驗收結果

語料：`kicad/kicad:10.0.8` 映像的 `/usr/share/kicad/{symbols,footprints,demos,template}`，用 `docker cp` 取出到 `~/kicad-corpus`（**不在 repo 內**，也不散佈；CC-BY-SA 4.0 含設計使用例外，僅供本機測試）。

**1. 往返無差異（完整語料，`tools/corpus-stats.mjs`）**

| 類型 | 檔案數 | 容量 | 位元組一致 | token 樹相同 | 解析錯誤 | 解析 | 序列化 |
|---|---|---|---|---|---|---|---|
| `.kicad_mod` 封裝 | 15,772 | 176.5 MB | 15,747（99.85%） | 15,771（100%） | 1 | 3.1 s | 5.9 s |
| `.kicad_sym` 符號庫 | 252 | 233.9 MB | 246（97.62%） | 252（100%） | 0 | 4.1 s | 5.7 s |
| `.kicad_sch` 原理圖 | 134 | 44.0 MB | 133（99.25%） | 134（100%） | 0 | 0.6 s | 1.1 s |
| `.kicad_pcb` 電路板 | 38 | 185.9 MB | 36（94.74%） | 38（100%） | 0 | 3.7 s | 7.4 s |

- 沒有任何檔案在往返後 token 樹不同。位元組不一致的檔案（共 34 個：封裝 25、符號庫 6、電路板 2、原理圖 1），實際檢查的原因有兩類：(1) **舊版 KiCad 的單行檔頭排版**，例如 `(kicad_symbol_lib (version 20211014) (generator kicad_sym…` 在同一行（版本 20201005–20230819 的符號庫與原理圖），我們改成 KiCad 10 的多行排版；(2) **第三方工具或手工編輯的排版**，例如 `(curved_edges no)(filter_ratio 0.9)` 擠在同一行、`(xy …\n)` 的括號位置不規則（`RoyalBlue54L-Feather.kicad_pcb`、`tinytapeout-demo.kicad_pcb`）。重新序列化後 token 樹相同，只有空白不同。
- 唯一的解析錯誤是上游語料本身壞掉的檔案：`demos/royalblue54L_feather/lib/footprints/…/CONN-SMD_5P-P0.50_HCTL_HC-FPC-05-09-5RLTAG.kicad_mod` 第 183 行是 `(curved_edges no)filter_ratio 0.9)`（編輯殘骸）。真的 `kicad-cli fp export svg` 也無法處理它（`Failed to create file`）。我們回報型別化的 `ParseError` 是正確行為。
- `.kicad_pro`、lib table、網表的往返都是位元組一致。
- 整個完整語料模式的 vitest（含 70／85 MB 電路板）：135 個測試通過，約 62 秒。

**2. 我們寫出的檔案能被真的 kicad-cli 開啟並匯出**（`oracle.test.ts`，需 `WEBOS_TEST_KICAD_CLI`）：往返後的符號庫（`sym export svg`）、封裝（`fp export svg`）、原理圖（`sch export pdf／netlist`）、電路板（`pcb export svg`／`drc`），以及**從頭建立**的原理圖／封裝／電路板，全部成功。22 個 oracle 測試全過。

**3. 解析 10 MB 級電路板 < 2 秒（Node `worker_threads`）**

語料中沒有剛好 10 MB 的電路板（有 5.8 MB 與 70／85 MB），以下是兩端的實測，10 MB 以線性推算：

| 檔案 | 大小 | Worker 內解析 | 端到端（含傳輸） | 主執行緒解碼 |
|---|---|---|---|---|
| `video.kicad_pcb` | 5.8 MB | 119–345 ms | 123–349 ms | 26–56 ms |
| `vme-wren.kicad_pcb` | 69.6 MB | 2.2–2.7 s | 2.3–2.9 s | 0.5–0.9 s |

- 線性推算 10 MB 約 0.3–0.5 s（Worker 內），明顯低於 2 s。
- `video.kicad_pcb`（188 封裝、2,118 焊盤、7,932 走線）的「解析＋萃取＋PCB 連通性」整段為 1.1 s；`vme-wren`（1,508 封裝、26,650 走線、128 銅區）為 4.5 s。
- **沒有在真實瀏覽器中量測**（沒有 Chromium）；Worker 的行為（Transferable、取消）由 `@webos/worker` 的測試涵蓋。

**4. 連通性與 kicad-cli 的比對**

- **原理圖**：語料中全部 34 個有根原理圖的專案（含階層、匯流排、多單元、群組標籤），共 **5,319 個網路**：**腳位歸屬 100% 一致**（`onlyOracle`＝0、`onlyMine`＝0），名稱 5,318／5,319 一致。
  - ~~唯一的差異：`royalblue54L_feather` 的 `/Debugger/SWD_TRG.~{RESET}`（我們給 `/SWD_TRG.~{RESET}`）~~ 已修正（2026-12-04），名稱 5,319／5,319 一致。原因不是匯流排群組的展開，而是命名優先權：上層的 bus 只有 sheet pin（沒有 bus 標籤）時，kicad-cli 以子圖紙**階層 bus 標籤**的成員命名，並覆蓋上層以同名區域標籤接到該成員的 net（即使刪掉子圖紙所有同名區域標籤，名稱仍是 `/Debugger/…`）；但另一張子圖紙同一條 bus 上的**區域 bus 標籤**仍優先（`vme-wren` 的 `/io_drivers_fp/F_IO0`）。因此優先權為：區域 bus 標籤成員（4.5）＞階層 bus 標籤成員（4.25）＞一般區域標籤（4）。構造情境「沒有 bus 標籤、兩側各有同名區域標籤」原本列為已知差異，現在也一致。
  - `oracle.test.ts` 內選了 12 個專案（涵蓋階層、bus、多單元、群組標籤）作為回歸測試，其餘用 `tools/netcmp-all.sh`。
- **PCB**（與 `kicad-cli pcb drc` 的 `unconnected_items` 比對，6 塊板）：
  - 5 塊已佈完線的板（`complex_hierarchy`、`pic_programmer`、`interf_u`、`ecc83-pp`、`StickHub`）：兩邊都是 **0 條**飛線，且每個 net 都是單一銅箔島——證明沒有把已連通的銅箔誤判為斷開。但 0＝0 對「飛線演算法」沒有鑑別力。
  - 唯一有鑑別力的是未佈線的 `multichannel_mixer-unrouted`（80 個 net，仍含部分走線、過孔與銅區）：原本我們 140 條、kicad-cli 148 條。查出兩個原因：(1) kicad-cli 的飛線節點包含**沒有焊盤的島**（孤立走線、孤立過孔），我們只用含焊盤的島（→147）；(2) 我們把一塊銅區所有層的所有填充合成一個島，KiCad 是每塊填充多邊形各自一個（→148）。修正後**總數 148＝148，80 個 net 的數量全部一致**；以項目 uuid 逐條比對，145/148 條的兩端相同，其中 2 條「不同」只是這份檔案的焊盤沒有 uuid 造成的比對假象，真正不同的 1 條在 GND（KiCad 的 C1.2 是通孔焊盤，銅區填充只碰到它的邊緣而不含圓心，KiCad 把它併入大島，我們把另一個小填充島當成獨立節點；規則未查明）。
  - **被否決的假設**：「項目的錨點（焊盤中心）必須落在填充多邊形內才算連接」使結果變差（160–163 條），已移除；「同封裝內同腳號／同 pinfunction 的焊盤視為連通」對 `multichannel`／`tinytapeout` 造成誤減，未採用。
  - 在 12 塊有 `kicad-cli pcb drc` 輸出的板上：10 塊總數一致（含 `multichannel_mixer-unrouted` 148＝148、`tinytapeout-demo` 1＝1）；**2 塊有殘差**：`One-Air-Max`（USB 連接器 4 個同名 `SHELL` 通孔焊盤，kicad-cli 視為連通、我們多報 2 條）、`CM5_MINIMA_3`（我們多報 1 條 GND）。
  - **殘差已修正（2026-12-04）**，語料中全部 18 塊板的飛線總數與 kicad-cli 相同：
    - `One-Air-Max`：連接 USB 外殼焊盤的是板上兩個**帶 net 的填滿 `gr_rect`**（F.Cu，KiCad 7+ 的板上銅層圖形可以有 net），不是「同名焊盤」規則。板上帶 net 的銅層圖形（line／rect／circle／arc／poly／bezier；填滿者為多邊形，外框依線寬加粗）現在與走線一樣是導體，也是飛線節點。封裝內的銅層圖形沒有 net，不參與。
    - `CM5_MINIMA_3`：多出的那條連到一塊沒有接觸任何東西的 GND 填充孤島。KiCad 不把「刻意保留的銅區孤島」放進飛線（connectivity_data.cpp：沒有焊盤、且只由單一 zone layer 構成的 cluster 跳過）；我們比照：沒有焊盤、只由單一塊填充構成的島仍是一個島，但不是飛線節點。只有走線或過孔的孤島仍是節點（與先前的 (1) 一致）。
  - 回歸測試（oracle.test.ts）要求 9 塊板（加入 `One-Air-Max`、`CM5_MINIMA_3`）的飛線總數與 kicad-cli 完全相等。

**5. 測試**：eda-core 共 9 個測試檔、157 個測試（135 個預設執行、22 個 oracle 需要 `kicad-cli`）；涵蓋往返與未知欄位保留（在清單中間注入未知節點，檢查存活且位置不變）、畸形輸入 fuzz（截斷的每個位置、隨機垃圾、極深巢狀、1 MB 字串）、每個文件類別的建立／修改／復原、座標變換、連通性、Worker 任務。整個前端：45 個測試檔、653 個測試通過；`tsc`、`npm run build` 通過。

### 已知缺口

- 沒有在真實瀏覽器量測 Worker 的解析時間；10 MB 是推算值。
- `eda-core` 的 Worker（`new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })`）尚未被任何 App 引用，所以 Vite 打包時它是否正確產生 chunk 還沒驗證；Phase 13 第一個使用它的 App 要確認（`@webos/model3d` 的 Vite 外掛已設定 `worker.format = 'es'`，需要加進 `vite.config.ts` 時一併處理）。
- 符號與封裝的「從函式庫載入」、庫表解析（`LibTable`）只有資料層；實際從 VFS 讀取函式庫、建立 eda-service 的索引（`POST /api/eda/parts/index`）由 Phase 13／14 的 App 負責。
- 轉換 KiCad 舊版格式到最新版（升級）：只實作了標頭版本更新；沒有欄位層級的轉換（例如 KiCad 9 的 numbered nets 只做讀取支援）。

## Phase 13：符號編輯器與原理圖補完

### 符號編輯器 `@webos/sym-editor`

#### 決策（D13S-n）

| # | 決策 | 理由 |
|---|---|---|
| D13S-1 | **編輯引擎獨立成 `@webos/sym-editor`**（純 TypeScript、無 DOM），建立在 eda-core 的 `SymbolLibDoc`／`EdaEditor` 上，不另建平行資料結構；UI（`apps/symbol-editor/`）只做畫面與互動，純邏輯（視圖、場景、點選、繪圖狀態機、腳位表模型）放在 `apps/symbol-editor/model.ts` 以便無瀏覽器測試。 | 沿用 D12-2：樹是唯一真相，未知欄位保留，沒動的檔案位元組不變。引擎與 UI 分離才能用 vitest 驗證大部分行為。 |
| D13S-2 | **復原快照的目標一律是頂層 `(symbol …)` 節點**，不對子符號或庫根做快照。`SymbolEditor.mutate` 包裝 `EdaEditor.edit`：丟錯時還原內容、不留歷史；沒有變化的修改（同值的欄位、旗標、腳位差異為空）直接不進歷史。 | `EdaEditor.edit` 的復原會把目標的子項換成快照複本，若先前的命令持有子節點（例如對子符號做快照），之後對上層做復原會使它失效，再復原就寫到已脫離樹的節點。只對頂層符號快照則節點身分穩定。無變化不進歷史是在瀏覽器實測發現的：輸入框的 `change` 事件重複觸發會產生空步驟，使得「復原一次」看起來沒有效果。 |
| D13S-3 | **項目以 `ItemRef = { symbol, unit, bodyStyle, index }` 定位**（index＝在子符號中的位置），不是節點物件。操作（新增／複製／搬單元）回傳新 ref；UI 的選取集是 ref 陣列，復原／重做後濾掉失效的。 | 復原會複製節點，物件參照不可靠；位置式參照在復原後仍有效。代價：在子符號前段插入圖形會讓後面腳位的 index 位移，所以 UI 每次新增後只選取新項目。 |
| D13S-4 | **符號庫的旋轉／鏡射用自己的 `xform.ts`**：只借用 eda-core `transformCoords` 的座標變換（`rotateAt:false`），腳位與文字的朝向角度自己以方向向量重算（y 向上）。 | eda-core 的 `transformAngle` 以 y 向下為準（`atan2(-y, x)`），用在符號庫（y 向上）時，腳位朝向的垂直分量會反號（實測：`rotate 90°` 把朝向 0 變成 270；水平鏡射正確、垂直鏡射錯）。**這是 eda-core 的缺陷**（`EdaEditor.rotate/mirrorVertical/transform` 對 `sym` 文件的 `at` 角度）：本工作沒有修改 eda-core，改由 sym-editor 繞過；建議之後在 eda-core 的 `transformCoords` 依 `DocKind` 處理角度，並加符號庫的角度測試。 |
| D13S-5 | **腳位表貼上**：分隔符號自動判斷（Tab → 逗號 → 分號 → 空白）；標題列用中英文同義詞辨識；沒有標題列時依內容判斷欄位（類型字、邊、單元、數字），並把判斷結果（`columns`）回傳給 UI 顯示。沒有類型欄時由名稱推測，沒有邊欄時電源上／地下／輸入左／輸出右／其餘左右平均。**配置**：每個單元一個本體矩形，半寬半高取間距的整數倍、腳從角落往內留一格，所以腳一定落在格點（預設 2.54 mm，可選 1.27 mm 密間距）；單元由欄位指定，或 `maxPinsPerUnit` 平均切、`powerUnit` 電源腳獨立。壞列略過並回報警告，不丟錯；列數有上限。 | 驗收需要從 datasheet／Excel 貼上腳位表建立 100+ 腳的 MCU。歧義處（單字母的類型縮寫、第一欄是名稱還是編號）寧可保守、並讓使用者看到判斷結果，而不是默默猜錯。 |
| D13S-6 | **繪圖用 2D canvas，不用 `@webos/gl2d`**。場景先轉成純資料的繪圖指令（`DrawOp`），再由很薄的 canvas 執行器繪製。 | 一個符號通常只有數十到數百個圖元，2D canvas 綽綽有餘，且原生支援文字（腳位名稱／編號／欄位）、虛線與 HiDPI；gl2d 的價值在數萬以上圖元的 PCB／原理圖，這裡引入著色器、SDF 文字圖集只會增加複雜度與無法在 Node 測試的部分。場景與點選是純函式，已有單元測試。（Phase 15 的 PCB 編輯器才需要 gl2d。） |
| D13S-7 | **檔案讀寫用既有的 `fsApi`（`src/api.ts`）**：讀 `fsApi.read`、寫 `fsApi.write(path, text, overwrite)`（儲存前比對 `mod_time`，被改過先確認）；沒有新增任何端點。在 WebOS 外（開發預覽）開啟時是獨立模式：沒有檔案路徑就從空白庫開始，儲存改為下載 `.kicad_sym`，`?sample=1` 載入 144 腳範例。`.kicad_sym` 的 fileHandler 是 `edit`、優先序 100（`src/apps.ts` 加一筆，`vite.config.ts` 的 `APP_PAGES` 加 `symbol-editor`）。 | 獨立模式讓 UI 可以在沒有 Gateway 的情況下用無頭瀏覽器做冒煙測試；正式使用仍由殼層以 `app.args` 傳入路徑。 |
| D13S-8 | **KiCad 10 的行為（`kicad-cli` 10.0.8 實測）影響引擎設計**：(a) De Morgan 由 `(body_styles demorgan)` 宣告；(b) 標頭欄位順序固定（見 README），`setHeaderNode` 依此插入；(c) **完全空白的單元在 `sym upgrade` 重存時被丟掉**，所以新增單元預設複製圖形，lint 對沒有腳位的單元警告；(d) 重存時衍生符號被移到檔尾，官方庫則依名稱排序且衍生符號混在其中，兩者 KiCad 都接受，所以新符號依名稱（碼位）順序插入（官方 223 個庫都是此順序）；(e) 官方庫的符號名稱排序是碼位序。 | 全部由 kicad-cli 輸出與官方語料實測得出，不是推測。 |
| D13S-9 | **庫表用 eda-core 既有的 `LibTable`**（`sym-lib-table` 讀寫、保留未知欄位與縮排），本套件只加 `readSymLibTable`（檢查種類）、`registerLibrary`、`expandLibUri`（`${KIPRJMOD}` 等變數）、`libraryNameFromFile`。UI 能讀庫表列出庫、把目前的庫登錄到庫表。 | 不重複實作；格式與 KiCad 相同（測試：讀入再寫出位元組相同）。 |
| D13S-10 | **衍生符號（`extends`）的圖形與腳位唯讀**：引擎對衍生符號的圖形／腳位操作丟錯，要先「展開成獨立符號」（`flattenSymbol`）或編輯父符號；欄位仍可覆寫。刪除有衍生符號的父符號預設拒絕，可選展開或連同刪除。跨庫複製／移動一律展開，因為目的庫不一定有父符號。 | KiCad 的衍生符號只允許覆寫欄位；避免產生 KiCad 不接受的檔案。 |

#### 驗證證據

- `cd web && npx vitest run packages/sym-editor apps/symbol-editor`：單元＋邏輯測試（無 `WEBOS_TEST_KICAD_CLI` 時 kicad-cli 測試略過）。
- `WEBOS_TEST_KICAD_CLI=…/scripts/kicad-cli-docker.sh KICAD_CORPUS_FULL=1 npx vitest run packages/sym-editor apps/symbol-editor src/apps.test.ts`：60 個測試全過，其中包含：
  - 144 腳、4 單元的 MCU 由貼上的腳位表產生 → `kicad-cli sym export svg --include-hidden-pins`（退出碼 0、4 張 SVG、文字數 ≥ 腳數×2）與 `kicad-cli sym upgrade --force`（退出碼 0）；KiCad 重存的輸出由我們的解析器讀回，**腳位集合（編號、名稱、類型、座標、朝向、單元）完全相同**，且再經我們讀寫位元組不變。
  - 編輯（移動腳位、改類型／名稱、隱藏、旋轉、弧／Bezier／文字／圓、新增單元與單元名稱、旗標、自訂欄位、封裝過濾、衍生符號、複製、De Morgan、更名、電源符號）後的庫被 kicad-cli 接受，重存後項目仍在。
  - 官方語料 `Timer.kicad_sym` 經「移動腳位、改類型、新增單元、加欄位」後被 kicad-cli 接受。
  - 官方語料**全部 223 個 `.kicad_sym` 載入→存檔位元組相同**；對每個庫的第一個符號做無變化的修改（歷史深度維持 0、內容不變）、以及一串編輯後全部復原（位元組相同）。
- 瀏覽器冒煙測試（Playwright＋Chromium headless，以 Vite dev server 的獨立模式，無頭瀏覽器與 Playwright 裝在 repo 外，不是專案相依）：載入 144 腳範例（144 列腳位表、4 單元、畫布有繪製）、切換單元、腳位表就地編輯與 Ctrl+Z 復原、方向鍵移動、R 旋轉／X 鏡射／Ctrl+D 複製／Delete、用滑鼠畫矩形／線／圓／弧／Bezier／多段線／文字、放置腳位、檢查分頁、貼上腳位表對話框（範例→建立）、De Morgan 與新增單元、欄位編輯、儲存下載（下載的檔案經 `kicad-cli sym export svg`／`sym upgrade` 退出碼 0、腳數保留）、庫間拖放複製；全程沒有 console 錯誤或警告。

#### 授權

- **沒有新增第三方相依**（引擎只用 eda-core、`@webos/cmd`；UI 只用 DOM 與 canvas）。
- 冒煙測試用的 Playwright（Apache-2.0）與 Chromium headless shell（BSD-3-Clause 等）只安裝在 repo 外的暫存目錄，不是 repo 的相依，沒有寫入 `package.json`。

#### 已知缺口（誠實列出）

- **沒有在真正的 WebOS 殼層＋Gateway 裡驗證**：開啟檔案（`webos.args()`＋`fsApi.read`）、儲存（`fsApi.write`＋`mod_time` 衝突確認）、庫表讀取與登錄、從檔案管理員用 fileHandler 開啟，這些程式路徑只通過型別檢查與 `vite build`，沒有實際執行；已驗證的是獨立模式（記憶體中的庫、下載儲存）。
- 畫布上沒有幾何控點：矩形／圓／文字可在右側面板輸入數值，線／多段線／弧／Bezier 的頂點不能單獨編輯（只能移動、旋轉、鏡射、刪除、改線寬線型填色）。
- 腳位名稱的 `~{…}` 上劃線、文字對齊／旋轉、`input_low`／`output_low` 等樣式的圖形是近似繪製，不是 KiCad 的逐像素結果；欄位文字只畫位置示意。
- `text_box` 只能顯示、移動、刪除，不能編輯文字；自訂 body style 名稱（`(body_styles "名稱1" "名稱2")`）可讀取但 UI 只提供單一／De Morgan 切換。
- 沒有跨符號的剪貼簿（只有 Ctrl+D 就地複製與庫間拖放整個符號）；庫表只能讀與登錄，沒有改名／移除項目的介面。
- 腳位表最多渲染 600 列（超過請用篩選）；沒有虛擬捲動。引擎在主執行緒執行（尚未量測上千腳符號的互動延遲；解析與序列化可改用 `EdaWorker`）。
- 鍵盤操作與螢幕閱讀器支援只做到基本（按鈕與輸入有 `aria-label`／title），沒有做完整的無障礙審查；文案只有繁體中文。無頭瀏覽器沒有 CJK 字型，截圖中的中文是方框，不影響功能。
- 腳位自動配置的類型／邊推測是啟發式（規則見 README）；對特殊命名（例如以數字開頭的訊號名）可能判斷成 `passive`，使用者可在貼上對話框確認欄位判斷、並在腳位表修正。
- **工作區現況**：`cd web && npx tsc -p .` 目前會因另一條工作線的 `packages/sch-tools/erc.ts`（使用 `Array.prototype.findLast`，tsconfig 的 `lib` 是 ES2022）失敗，與本工作無關；排除該目錄後本工作的檔案沒有型別錯誤，`npx vite build`（輸出到暫存目錄）成功。`npm run build` 因同一個原因在 `tsc` 階段停住，所以「`npm run build` 通過」這項驗收目前**無法在整個工作區上證明**。

### 原理圖補完 `@webos/sch-tools`

#### 一、決策（D13C-*）

- **D13C-1 自有連線圖 `graph.ts`，不改 eda-core。** eda-core 的 `buildSchConnectivity` 只輸出網路，不保留「項目層級子圖」（ERC 需要：電源接腳、NC、標籤、圖紙接腳、導線各自在哪個子圖）。因此另寫 `buildGraph`，並以測試斷言其接腳分割與 eda-core 完全一致。理由：eda-core 已對 kicad-cli 驗證，不應為 ERC 的需要而動它。
- **D13C-2 ERC 以 kicad-cli 為 oracle 逆向校準。** 實驗（12 個語料專案＋約 60 個合成情境 `tools/lab-scenarios.mjs`）得出 pin_to_pin 排序／配對、not_driven 每網一報、pin_not_connected 子圖規則、各違規的「圖紙歸屬」差異（部分一律記在根圖紙）等；細節見 `packages/sch-tools/README.md`。預設針腳矩陣取自語料 `.kicad_pro`（13 份完全相同）。
- **D13C-3 `unannotated`／`duplicate_reference` 只在我們的 ERC 內，預設開啟（`annotationChecks`）。** kicad-cli 不執行這兩項（只有 GUI 會），所以無法驗證，訊息文字憑記憶；oracle 測試以 `annotationChecks:false` 比對。理由：使用者在編輯器內需要這兩項。
- **D13C-4 接點規則。** 需要接點＝（導線端點＋每符號一個接腳）在同一點 ≥3，或一條穿越導線加任一端點。`updateJunctions` 可補缺並移除多餘者。語料驗證見下。
- **D13C-5 繪製管線：符號圖形 → `Scene` → SVG／PDF／Canvas2D 共用。** UI 的 Canvas 與匯出使用同一個 `buildScene`，避免兩套繪製邏輯不一致。
- **D13C-6 PDF 手寫最小 PDF（Helvetica、Latin-1），不引入第三方套件。** 理由：授權零風險、體積小；代價是非 Latin-1 文字無法顯示。
- **D13C-7 跨探測協定 `webos.eda.xprobe/1`。** 訊息：`select`／`clear`／`selected`／`hello`；目標：`reference`／`net`／`pin`／`uuid`／`sheet`。`isXProbeMessage` 驗證長度與數量；`postXProbe` 強制指定 origin（不使用 `'*'`），App 只接受同源訊息。只定義協定與原理圖端。
- **D13C-8 符號庫來源。** App 從專案 `sym-lib-table` 中 `${KIPRJMOD}` 的條目載入，另可手動加入 `.kicad_sym` 路徑；不發明新端點，檔案讀寫用 SDK `webos.fs.readText` / `webos.fs.write`（Gateway `/api/fs/files/...`），儲存前比對根檔 `mod_time` 防覆寫。
- **D13C-9 App 邏輯與 DOM 分離。** `apps/schematic/model.ts`（專案載入／存檔、視圖、命中測試、框選、互動狀態機、屬性描述）為無頭、可 vitest 測；`ui.ts`／`main.ts` 只做 DOM／Canvas 薄層。
- **D13C-10 註冊。** `src/apps.ts` 新增單一 `schematic` 條目（`.kicad_sch`，role `edit`）；既有 kicad 檢視器條目保留為預覽。`vite.config.ts` 的 APP_PAGES 加入 `schematic`。

#### 二、授權

未新增任何第三方相依（PDF、SVG、字型度量皆自寫），故無授權條目需加入 `docs/LICENSES.md`。

#### 三、驗證結果（以 kicad-cli 10.0.8 為 oracle）

##### ERC：12 個語料專案 × 2 種設定

專案：complex_hierarchy、ecc83-pp、interf_u、kit-dev-coldfire-xilinx_5213、multichannel_mixer、One-Air-Max、pic_programmer、StickHub、tinytapeout-demo、video、CM5_MINIMA_3、mainsheet（涵蓋階層、匯流排、多單元、大型專案）。
變體 A＝專案自帶嚴重度；變體 B＝所有規則設為 warning（讓 kicad-cli 輸出全部規則）。
表格格式「我們/kicad-cli」，`·`＝兩邊皆 0；由 `tools/erctable.mjs` 以快取的 kicad-cli JSON 產生。

##### 變體 A：專案自帶嚴重度

| 類型 | complex_hierarchy | ecc83-pp | interf_u | kit-dev | multichannel_mixer | One-Air-Max | pic_programmer | StickHub | tinytapeout-demo | video | CM5_MINIMA_3 | mainsheet |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| endpoint_off_grid | · | · | · | · | · | · | · | · | 43/43 | · | · | · |
| footprint_link_issues | 25/25 | 6/6 | 22/22 | 103/103 | 38/38 | 204/204 | 44/44 | · | 131/131 | · | 4/4 | · |
| isolated_pin_label | · | · | · | · | · | 1/1 | · | · | · | · | · | · |
| lib_symbol_issues | · | · | · | · | · | 375/375 | · | · | · | 18/18 | 110/110 | 19/19 |
| multiple_net_names | · | · | · | · | · | 2/2 | · | · | 1/1 | · | · | · |
| pin_not_connected | · | · | · | · | 1/1 | · | · | · | 2/2 | · | · | · |
| pin_not_driven | · | · | · | · | · | 41/41 | · | · | · | · | · | · |
| pin_to_pin | · | · | · | · | · | 390/390（夥伴型別配對 331）⚠ | · | · | 2/2 | · | · | · |
| power_pin_not_driven | · | · | · | · | 3/3 | 7/7 | · | · | 2/2 | · | · | · |
| same_local_global_label | · | · | · | · | · | 1/1 | · | · | · | · | · | · |
| similar_labels | · | · | · | · | · | · | · | · | 6/6 | · | · | · |
| unconnected_wire_endpoint | · | · | · | · | · | 5/5 | · | · | · | · | · | · |
| wire_dangling | · | · | · | · | · | 1/1 | · | · | · | · | · | · |
| 欄位不符（見下） | 0 | 0 | 0 | 0 | 6 | 280 | 0 | 0 | 1 | 0 | 0 | 0 |

##### 變體 B：全部規則設為 warning

| 類型 | complex_hierarchy | ecc83-pp | interf_u | kit-dev | multichannel_mixer | One-Air-Max | pic_programmer | StickHub | tinytapeout-demo | video | CM5_MINIMA_3 | mainsheet |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| endpoint_off_grid | · | · | · | · | · | · | · | · | 43/43 | · | · | · |
| footprint_filter | 9/9 | · | 2/2 | 59/59 | · | 2/2 | 14/14 | 67/67 | 5/5 | 125/125 | 6/6 | 12/12 |
| footprint_link_issues | 25/25 | 6/6 | 22/22 | 103/103 | 38/38 | 204/204 | 44/44 | · | 131/131 | · | 4/4 | · |
| four_way_junction | · | · | · | 3/3 | 13/13 | 12/12 | 4/4 | 1/1 | 5/5 | · | · | · |
| isolated_pin_label | · | · | · | · | · | 1/1 | · | · | · | · | · | · |
| lib_symbol_issues | · | · | · | · | · | 375/375 | · | · | · | 18/18 | 110/110 | 19/19 |
| multiple_net_names | · | · | · | 13/13 | · | 2/2 | · | · | 1/1 | 2/2 | · | · |
| pin_not_connected | · | · | · | · | 1/1 | · | · | · | 2/2 | · | · | · |
| pin_not_driven | · | · | · | · | · | 41/41 | · | · | · | · | · | · |
| pin_to_pin | · | · | · | · | · | 390/390（夥伴型別配對 331）⚠ | · | · | 2/2 | · | · | · |
| power_pin_not_driven | · | · | · | · | 3/3 | 7/7 | · | · | 2/2 | · | · | · |
| same_local_global_label | · | · | · | · | · | 1/1 | · | · | · | · | · | · |
| similar_labels | · | · | · | · | · | · | · | · | 6/6 | · | · | · |
| unconnected_wire_endpoint | · | · | 135/135 | · | · | 5/5 | · | · | · | 979/979 | · | · |
| wire_dangling | · | · | · | · | · | 1/1 | · | · | · | · | · | · |
| 欄位不符（見下） | 0 | 0 | 0 | 10 | 18 | 289 | 4 | 0 | 6 | 2 | 0 | 0 |

**各類型的「數量」在 12 專案 × 2 變體全部相同；「類型＋項目 uuid」逐筆相同，下列例外。**

##### 與 kicad-cli 的所有差異及原因

1. **pin_to_pin 的夥伴接腳型別（One-Air-Max：331/390 一致，約 85%；tinytapeout 全一致）。** 每個網路的違規數相同，也就是「哪些接腳有衝突」相同；但 kicad-cli 在多個候選夥伴中挑哪一個，取決於其內部指標（記憶體）順序，無法由輸入決定。我們用「同子圖優先，否則第一個衝突者」，已是最佳近似。訊息文字中的夥伴型別因此有約 15% 不同。
2. **power_pin_not_driven／pin_not_driven／multiple_net_names／same_local_global_label：以「網路」為單位一致，被點名的那一支接腳或標籤、座標、所屬圖紙可能不同**（表中「欄位不符」多數來自此：multichannel_mixer 6、tinytapeout-demo 的 multiple_net_names、kit-dev 10 等）。kicad-cli 在同一網路內挑哪一個項目取決於內部迭代順序；我們固定選最後一個符合條件者。條目數與網路皆相同。
3. **four_way_junction：以訊息中的座標（x·1e4, y·1e4）比對，數量與位置相同**；差異只在「列出哪幾個項目的座標」（連到同一點的 ≥4 個項目中選哪兩個，pic_programmer 4 筆、tinytapeout-demo 4 筆、kit-dev 1 筆）。
4. **欄位不符總數：** pic_programmer（4）全為 four_way_junction 的項目挑選；video（2）全為 multiple_net_names 的挑選；kit-dev（10）為 1 筆 four_way＋multiple_net_names 挑選；皆為上述 2、3 項同類，已逐筆檢視。One-Air-Max（變體 B 289）＝pin_to_pin 夥伴型別 267＋four_way_junction 9＋pin_not_driven 4＋power_pin_not_driven 7＋multiple_net_names 1＋same_local_global_label 1；multichannel_mixer（變體 B 18）＝four_way_junction 12＋power_pin_not_driven 6；tinytapeout-demo（6）屬差異 2、3。
5. **合成情境（`tools/lab-scenarios.mjs`，約 60 個）**：全部一致，除了 (a) `bus_to_net_conflict` 的「接腳落在匯流排端點」情境（我們與 kicad-cli 不同，未解）；(b) `similar_power`／`similar_label_power` 的項目順序不同（數量相同）。
6. **`unannotated`／`duplicate_reference`：kicad-cli 不輸出，無法比對**（見 D13C-3）。

##### 編輯往返（complex_hierarchy）

以 `SchEditor` 編輯：放置符號、導線（自動 T 接點）、local／global 標籤、電源符號、NC、新增階層圖紙（含子檔與同步圖紙接腳）、標註；存檔後 kicad-cli 全部接受：`sch erc`、`sch export netlist`、`sch export pdf`、`sch export svg`、`sch export bom`。網表含預期的新網路；原有網路不變，只有 GND 多了新放置的接腳。我們的 ERC 與網表在編輯後的設計上也與 kicad-cli 一致。（`oracle.test.ts` 內有此測試。）

##### BOM

與 `kicad-cli sch export bom` **位元組完全相同**：8 個專案 × 4 種選項（預設、分組、分組不用範圍、自訂欄位）。例外：`--sort-field Value` 的依值排序只是近似（SI 單位排序），已排除在測試外。

##### SVG（對 `kicad-cli sch export svg`）

pic_programmer、complex_hierarchy、StickHub、video、kit-dev、multichannel_mixer 六個專案：頁面尺寸（容差 0.02 mm）、導線數（匯流排出口計入導線）、導線外框、接點數一致。**不一致：** kicad-cli 的 `<text>` 約多 1.5–2 倍（圖框座標字母／格線標籤等我們未逐字繪製）；符號圖形細節（針腳形狀僅處理反相與時脈）未逐像素比對。

##### 接點自動化（對語料現有檔案）

4293 個語料既有接點全部被我們的規則辨識為「需要」（召回 100%）；另有 12 個我們認為需要但檔案內沒有（0.28%，精確度 99.72%）。

##### 測試與建置

- `npx vitest run packages/sch-tools apps/schematic`：單元＋App 模型共 48 項通過（oracle 40 項在未設環境變數時略過）；oracle 測試 41 項（`WEBOS_TEST_KICAD_CLI=… npx vitest run packages/sch-tools/oracle.test.ts`，約 107 秒）全部通過。
- `npx tsc -p .` 無錯誤；`npm run build` 通過（schematic chunk 約 111 kB）。

#### 四、已知缺口（未做或未驗證）

- **UI 未經瀏覽器驗證**：dev server 可啟動且 `/apps/schematic/` 回 200，但本環境的整合瀏覽器連不上本機埠（ERR_CONNECTION_REFUSED），也沒有本地 Chromium／Playwright，所以沒有做畫面冒煙測試。UI 的邏輯由 `apps/schematic/model.test.ts`（13 項）以無頭方式覆蓋；Canvas 繪製、對話框、面板、事件綁定未被實際操作過。
- ERC 未實作：`bus_to_bus_conflict`、`bus_definition_conflict`、`bus_entry_needed`、`bus_label_syntax`、`lib_symbol_mismatch`、`extra_units`、`label_multiple_wires`、`stacked_pin_name`、`ground_pin_not_ground`、`missing_*_pin`；`unit_value_mismatch` 在實驗中從未被觸發，未實作。
- `unresolved_variable` 的變數集合為啟發式；`different_unit_net` 的網路名稱為近似；`bus_to_net_conflict` 對「接腳在匯流排端點」不一致。
- `unannotated`／`duplicate_reference` 訊息文字未驗證（D13C-3）。
- SVG／PDF：文字元素數量與 kicad-cli 不同；PDF 僅 Helvetica／Latin-1；針腳形狀只處理反相與時脈。
- BOM `--sort-field` 依值排序近似。
- 部分違規的「圖紙歸屬」與挑選的項目依 kicad-cli 的內部順序，只能近似（見差異 1–4）。
- 跨探測：只定義訊息協定與原理圖端，PCB 端／其他 App 未接。
- **給父代理的 eda-core 觀察（未修改）：** `buildSchConnectivity` 不會把「放在匯流排中段的匯流排出口」接上匯流排（只影響 `net_not_bus_member` 類判斷，本套件在自己的圖中處理）。

## 工具鏈升級（Phase 1 之後）

| # | 決策 | 理由 / 如何回復 |
|---|---|---|
| DU-1 | Go 1.27.2 與 Node 24 安裝於使用者目錄（`~/.local/go`、`~/.local/node`，已驗證 SHA-256），並在 `~/.bashrc` 加入 PATH；`go.mod` 設為 `go 1.25.0`。 | 沒有 sudo 權限；1.25 是 `os.Root.Rename/RemoveAll` 所需的最低版本。刪除這兩個目錄與 `.bashrc` 中的區塊即可回復。 |
| DU-2 | `Principal` 與 `VolumeConfig` 移到 `internal/common`（vfs 以型別別名沿用），供 Gateway 與各服務共用。管理員群組名為 `admin`，新使用者的預設群組為 `users`。 | 避免各套件重複定義。 |
| DU-3 | 設定新增 `data_dir`（預設 `./data`）、`socket_dir`（預設 `<data_dir>/run`）、`auth`、`upload`、`volumes`、`jobs`、`sys`、`term`、`gateway.web_dir`。未設定 volumes 時預設兩個：`user`（per-user，位於 `<data_dir>/home`）與 `shared`（`users` 群組可讀寫、`admin` 群組可管理、有回收桶）。相對的 volume 根目錄以 `data_dir` 為基準。 | 後續 Phase 需要這些設定；要把資料放到 SSD、與系統碟分開，只需修改 `data_dir`。 |

## Phase 11（前端）

| # | 決策 | 理由 / 如何回復 |
|---|---|---|
| D11F-1 | 共用套件放在 `web/packages/<名稱>/`（`index.ts` ＋ 檔案），以 `@webos/<名稱>` 引用：`web/tsconfig.json` 的 `paths` 與 `web/vite.config.ts` 的 `resolve.alias` 都要設定，測試納入 `packages/**/*.test.ts`。**與 PLAN.md 的頂層 `packages/` 不同。** | 前端的 `tsc`、Vite、vitest 都以 `web/` 為根；放在 `web/` 外面需要處理 `include`、`server.fs.allow`、`node_modules` 解析，沒有好處。要搬到頂層只需改兩個別名與 `include`。 |
| D11F-2 | App manifest v2：`AppDef.extensions` 換成 `fileHandlers: FileHandler[]`（`ext`／`mime`／`role`／`priority`）。`ext` 與 `mime` 符合任一即可；`mime` 支援 `image/*`；兩者都沒有或格式錯誤的規則永遠不符合。候選依 `priority`（大到小）、角色（open、edit、preview）、登錄順序排序；內建 App 的優先序為 100、服務動作為 50。MIME 只由副檔名推測（`filetypes.mimeOf`，涵蓋 Gateway inline 白名單中的媒體，不含 SVG），呼叫端也可以傳入 mime。`buildAssociations` 回傳 `Associations`（規則清單）而非 `Map`，`handlersFor(path, assoc, mime?)` 簽名向後相容。 | 沿用原本「內建優先、再服務動作」的順序，已有的 App 行為不變。MIME 規則讓之後的檔案類型（例如依內容判斷）不用逐一列副檔名。 |
| D11F-3 | 預設開啟方式只存在殼層：新增 SDK 方法 `app.handlers`（候選＋目前預設）、`app.openWith`、`app.setDefault`（皆以 `appId` 或 `appId:action` 為鍵），設定存在 `files.defaultApps`（副檔名 → 鍵）。檔案管理員「開啟方式 ▸」「設為預設應用程式 ▸」用兩層 `showMenu` 實作（沒有新增選單元件）；雙擊仍呼叫 `app.open`，由殼層選「使用者設定的預設，否則優先序最高者」。候選中沒有文字編輯器時，「開啟方式」補上它（與舊選單相同，所有檔案都能用文字編輯器開啟），但它不能設為預設。 | 只有一個寫入者（殼層），App 不直接碰 localStorage；使用者選的 App 已不存在時自動退回優先序最高者。 |
| D11F-4 | 設定存在 `localStorage['webos.settings.v1:<user_id>']`，格式 `{v, values}`；讀回的資料視為不可信（逐鍵驗證，不合法就用預設值但不覆寫）；未知的鍵與頂層欄位寫回時原樣保留；每次寫入前先重新讀取，避免多個視窗互相覆蓋。快捷鍵的使用者覆寫是一個設定值（`shortcuts.overrides`）；`Mod` 在 macOS 是 Cmd、其他是 Ctrl。 | 與 D7-5 的版面保存、D8-5 的剪貼簿一致（依使用者分開、驗證後使用）。 |
| D11F-5 | 主題：`Theme` 把解析後的 `light`／`dark` 寫在 `<html data-theme>`，由各 App 的 CSS 用屬性選擇器切換變數；目前只有 gl-demo 提供深色變數（`base.css`、殼層原本沒有主題）。 | 先讓新 App 遵守主題；其餘 App 之後只要補 `:root[data-theme='dark']` 的變數。 |
| D11F-6 | Worker 池：Worker 在需要時才建立；取消排隊中的任務直接移除，取消執行中的任務先送 `cancel`，Worker 在 `cancelTimeoutMs`（預設 250 ms）內沒有回覆（同步迴圈無法收到訊息）就終止並汰換。`defineWorker` 在任務結束後才回覆「已取消」，所以任務要用 `ctx.signal` 配合（可在 await 之間讓出執行緒）。Worker 內部錯誤只讓該任務失敗；`error` 事件視為 Worker 崩潰，終止並在下次需要時重建。測試用的假 Worker（`packages/worker/testing.ts`）在同一執行緒模擬。 | 同步的長迴圈無法被「協作式」取消，終止是唯一可靠的辦法；協作式取消保留 Worker（不用重新載入 WASM 或資料）。 |
| D11F-7 | gl2d：世界座標 y 向下（與畫面、KiCad 一致）。線段、圓、弧、文字都是 instanced quad，片段著色器用距離場做抗鋸齒；頂點著色器以「世界座標 − 視圖中心」再縮放，只有視圖 uniform 每幀改變。批次（`LineBatch` 等）是交錯的 `Float32Array`，顏色打包成 RGBA8 放在同一塊記憶體；`version` 沒變就完全不碰 GPU 緩衝區。多邊形用耳切法（含孔，用「最近且可見」頂點連橋）。字型圖集在執行時用 Canvas 繪製 ASCII、以 EDT 轉成 SDF（單通道 R8）。R-tree 用 STR 批次載入、R*-tree 風格分裂、移除時重新插入孤兒項目。`gl.finish()` 在 Chrome 不會阻塞，量測 GPU 時間改用讀回一個像素（`Renderer2D.finish()`）。 | 純邏輯（視圖、R-tree、三角化、批次、SDF、文字排版）都可在 Node 測試；GL 層只剩約 400 行，用記錄呼叫的假 GL 驗證「10 萬線段 = 一次 instanced draw、一次上傳」。 |
| D11F-8 | geom：使用 clipper2-wasm 的 **64 位元整數 API**（`Union64`、`InflatePaths64`…），座標在包裝層乘以 `10^precision`（預設 4，0–8）取整；不用 `*D`（double）版本。`area`／`pointInPolygon` 另有純 JS 版（同步、不需載入 WASM），測試與 WASM 版互相比對。 | 實測 `*D` 版的縮放不精確（precision 0 → 解析度 0.5、1 → 0.125、2 → 1/64，10.4 變成 10.375），與文件宣稱的十進位精度不符；整數 API 結果精確。 |
| D11F-9 | **CSP 與 WASM**：Gateway 的 CSP（`script-src 'self'`）下，Clipper2 的 WASM 無法執行：(1) `WebAssembly.instantiate` 需要 `'wasm-unsafe-eval'`；(2) Emscripten embind 用 `new Function` 產生呼叫包裝，需要 `'unsafe-eval'`。我們不放寬 `unsafe-eval`，改在建置時以 Vite 外掛（`packages/geom/vite-plugin.ts`）把 clipper2z.js 的兩處 `new Function` 換成行為相同的閉包版本（測試逐一比對原版模板；套件升級而找不到預期片段時建置失敗）。**Gateway 的 `script-src` 已加上 `'wasm-unsafe-eval'`**（`cmd/gateway/static.go` 的 `webCSP`，已加入並有測試）。已在瀏覽器驗證：加上 `'wasm-unsafe-eval'` 後 CSP 下可執行聯集／位移。 | 不削弱整個站台的 CSP。`'wasm-unsafe-eval'` 只允許編譯 WASM，不允許 eval 字串。 |
| D11F-10 | WASM 載入：動態 `import()` 取得 ES 版 glue；瀏覽器用 `clipper2z.wasm?url` 取得雜湊後的資產網址再傳給 `locateFile`，Node（vitest）讓套件自己讀檔，所以測試跑的是真正的 Clipper2。 | `npm run build` 會輸出 `assets/clipper2z-<hash>.wasm`（213 KB），第一次呼叫才載入。 |
| D11F-11 | 示範 App `gl-demo` 登錄為內建 App（id `gl-demo`，「繪圖示範」）；`vite.config.ts` 的頁面改成 `APP_PAGES` 清單，`apps.ts` 的 `BUILTIN_APPS` 每個 App 一行，新增 App（例如 kicad viewer）各加一筆即可。`?bench=1` 會自動跑量測並把結果放在 `window.__bench`（`n` 參數可指定線段數）。 | 驗收需要可重現的 FPS 量測；不影響一般使用。 |
| D11F-12 | 專案沒有 `@types/node`，所以測試中用到的 Node API（`node:events`、`node:fs`）以 `packages/node-shims.d.ts` 宣告最小型別。 | 規定不新增依賴。 |

## Phase 12A：KiCad 介面框架（v3）

| # | 決策 | 理由 / 如何回復 |
|---|---|---|
| D12A-1 | **KiCad 動作與預設鍵的唯一來源是 KiCad 10.0.8 實際寫出的 `user.hotkeys`**（`web/packages/kicad-ui/kicad10/default.hotkeys`，864 個動作，格式「動作名稱 TAB 主要鍵 TAB 第二鍵」）。取得方式：在 `kicad/kicad:10.0.8` 加裝 Xvfb／xdotool 的本機輔助映像中開啟原理圖編輯器 → 偏好設定 → 確定，KiCad 會寫出所有已登錄動作（含 PCB、3D、GerbView、圖框編輯器）的預設值。手冊表格（`KICAD10_HOTKEYS.md`）保留作為英文名稱與說明的對照。 | 動作名稱與預設鍵是功能性資料，不是程式碼。更新 KiCad 版本時重跑同一程序並比對差異。輔助映像只在開發機使用，不入 repo、不散佈。 |
| D12A-2 | KiCad 的 `Close`（`Ctrl+W`）與 `Quit`（`Ctrl+Q`）是標準選單項目，**不在** `user.hotkeys`；框架要另外登錄（固定鍵，不可自訂，比照 KiCad）。 | 實測 `user.hotkeys` 沒有這兩個動作，手冊的 Common 表有。 |
| D12A-3 | `@webos/settings` 的 `Shortcuts` 擴充而非另寫：範圍（`scope`，`setScopes` 由內到外，未指定範圍＝全域、最後才比對；不同範圍的同一鍵不算衝突）、第二組合鍵（`combo2`，覆寫存為 `<id>#2`）、`ctrlIsMod`（KiCad 在 macOS 上 Ctrl＝Cmd）、`user.hotkeys` 匯入匯出（KiCad 自己的預設檔匯入後再匯出逐位元組相同）。KiCad App 的範圍用動作名稱的第一段（`common`、`eeschema`、`pcbnew`、`3DViewer`、`gerbview`、`plEditor`），12A 的工具框架再細分到工具。 | 既有 API 完全相容（未指定範圍時行為不變）；全部前端測試通過。 |
| D12A-4 | 符號鍵比照 KiCad 以「產生的字元」比對並忽略 Shift（`{`＝Shift+[、`+`＝Shift+=、`~`、`<`）；Shift 加符號鍵時另以實體鍵（`KeyboardEvent.code`）的未加 Shift 字元再比對一次，讓 `Ctrl+Shift+.` 這類綁定可用。`parseCombo` 支援單獨的 `+` 與 KiCad 鍵名 `Back`。 | 非美式鍵盤上符號位置不同，以字元比對與 KiCad 的行為一致。 |
| D12A-5 | 瀏覽器保留鍵（`BROWSER_RESERVED`：`Ctrl+N/T/W/Q`、`Ctrl+Shift+N/T/W`、`Ctrl+(Shift+)Tab`、`Ctrl+PgUp/PgDn`）在鍵盤未鎖定時自動得到替代鍵：先 `Ctrl+Alt+<鍵>`，被任何範圍占用時改 `Alt+Shift+<鍵>`；**同一個保留鍵的所有動作共用同一個替代鍵**（例如四個工具的 `Ctrl+N`），依範圍分派。實例：`Ctrl+W`（Track Corner Mode 45）→ `Alt+Shift+W`（`Ctrl+Alt+W` 已是 Track Corner Mode 90）。`setKeyboardLocked(true)`（全螢幕＋Keyboard Lock）時不產生替代鍵。 | PARITY §3.3。保留清單是初步判斷，瀏覽器實測後修正並同步更新 `KICAD10_HOTKEYS.md`（有測試保證兩者一致）。 |
| D12A-6 | **選單樹以 AT-SPI 從 KiCad 10.0.8 自動讀出**（`scripts/kicad10-ui/record.sh`，結果在 `web/packages/kicad-ui/kicad10/*.md`），不手抄、不靠截圖辨識。輔助映像在官方映像上加裝 Xvfb、openbox、AT-SPI、xdotool；容器 `--network none --cap-drop ALL`。第一次啟動精靈的按鈕不在 AT-SPI 中，以點擊相對位置按完（預設選項）。 | 可重複、可比對差異（升級 KiCad 版本時重跑即可）；選單項目名稱、順序、分隔線、勾選狀態與顯示的快捷鍵都是精確資料，可直接作為 12A 的自動比對基準。工具列（AUI）不在 AT-SPI 中，另行記錄。 |
| D12A-7 | **KiCad 介面資料放在 `web/packages/kicad-ui/kicad10/`**（原本在 `docs/kicad10-ui/`）。 | Docker 建置只複製 `web/`，`.dockerignore` 排除 `docs/`；App 要在建置時以 `?raw` 打包選單樹與快捷鍵，資料必須在 `web/` 內。`record.sh` 直接寫到新位置。 |
| D12A-8 | **選單項目 → 動作**以「正規化路徑（去掉結尾 `...`／`…`）→ KiCad 動作名稱」的對照表表示（例如 `eeschema.ts` 的 `EESCHEMA_MENU_ACTIONS`），只列能確定的項目；沒列或沒實作的項目顯示但停用、提示「尚未支援」。選單的勾選狀態一律由動作的 `checked()` 決定（記錄中的 ☐／☑ 不可靠：wx 只在選單打開時才更新勾選狀態）。 | AT-SPI 讀不到選單項目背後的動作名稱；以測試確認對照表的路徑都在記錄的選單中、動作名稱都在 `default.hotkeys` 中，且 KiCad 選單上顯示的鍵等於該動作的預設鍵（交叉驗證對照正確）。 |
| D12A-9 | **未實作但有預設鍵的動作仍然吃掉按鍵**（不讓瀏覽器執行預設行為，例如 `Ctrl+F` 開瀏覽器尋找），並在狀態列提示「尚未支援：<選單路徑>」。例外：焦點在按鈕／連結上時 `Tab`、`Enter`、`Space` 留給鍵盤操作；對話框或選單開啟時暫停全部快捷鍵；選單開啟時鍵盤只操作選單。 | 與 KiCad 相同（快捷鍵屬於編輯器）；同時不破壞側邊面板的鍵盤操作。 |
| D12A-10 | KiCad 編輯器的選單與工具列提示**維持 KiCad 英文原名，不做繁中翻譯**（2026-12-04 使用者決定，取代原本「等 12A 翻譯檔」的規劃）。面板內 WebOS 自己的說明文字仍是繁中。 | 使用者要與 KiCad 一致的介面，翻譯不是需求。 |
| D12A-11 | **工具列以 KiCad 自己寫出的 `*-toolbars.json` 為準**（勾選「Customize toolbars」後按 OK 取得預設內容）。半自動：每個編輯器以 `xdotool` 點一次設定頁。曾嘗試全自動（鍵盤走訪頁面樹、AT-SPI 連續查詢），會讓 KiCad 的無障礙橋接卡住（`atspi_error: timeout from dbind`），放棄。 | JSON 含動作名稱、群組、分隔線與控制項（`control.currentVariant` 等），不需要從截圖辨識。程序寫在 `kicad10/README.md`。 |
| D12A-12 | **圖示**：自繪 24×24 SVG（`kicad-ui/icons.ts`），語意與配色方向接近 KiCad（導線綠、匯流排藍、刪除／錯誤紅、標籤橘、圖紙紫），線條用 `currentColor` 隨主題；不描摹 KiCad 的 GPL 圖示（使用者決定）。以 `innerHTML` 放入 `<svg>`（只有呈現屬性，沒有 `style`，符合嚴格 CSP）。沒有自繪圖示的動作顯示名稱縮寫。 | 測試保證原理圖三條工具列的每個動作都有自繪圖示。之後的編輯器（符號、封裝、PCB…）在遷移時補齊。 |
| D12A-13 | 工具列中**未實作的工具照樣顯示但停用**（提示「尚未支援」），版面與 KiCad 相同；群組按鈕顯示被勾選或最後使用的項目，點右下角三角形（或右鍵、Alt＋點）展開。原理圖的舊功能「整理接點」不在 KiCad 工具列中，暫放在左側面板底部。 | PARITY §2.2。KiCad 本身在拖曳時自動處理接點，之後實作 KiCad 的行為後移除這個按鈕。 |
| D12A-14 | **桌面上只有一個「KiCad」**（`kicad`，`web/apps/kicad-project/`，對應 KiCad 的專案管理員）：以 `.kicad_pro` 開啟整個專案（左側專案樹〔原理圖依階層排列〕、右側啟動原理圖／符號／PCB 編輯器、下方製造輸出），沒有參數時顯示最近開啟的專案（`localStorage`，最多 10 筆）。原理圖編輯器、符號編輯器、KiCad 檢視器標為 `hidden`（`AppDef.hidden`）：不列在桌面與開始選單，但仍可由專案管理員或檔案關聯開啟。`.kicad_sch`／`.kicad_sym` 的「開啟」改為對應的編輯器。 | 與 KiCad 相同的使用方式（使用者要求）。PCB 編輯器與封裝編輯器尚未提供，工具按鈕顯示但停用（PCB 暫以檢視器唯讀開啟）。 |
| D12A-15 | **KiCad 檢視器（KiCanvas）逐步淘汰**：只剩 `.kicad_pcb` 以它「開啟」，`.kicad_sch`／`.kicad_pro` 降為「預覽」（「開啟方式」中仍可選）。PCB 編輯器完成後移除這個 App 與 `web/public/vendor/kicanvas`。製造輸出已搬到專案管理員（同一個 `eda.export` 任務）。 | 使用者要求。保留 PCB 檢視避免功能倒退。 |
| D12A-16 | **原理圖文字以 KiCad 的規則擺放**（以 `kicad-cli sch export svg` 比對，`sch-tools/tools/textcmp.mjs`）：符號欄位與符號庫文字在未變換座標算文字框、套符號變換（不含符號庫 y 向上翻轉）後畫在框中心，符號轉 90°／270° 時水平／垂直對調；符號庫中 `(text … (at x y 角度))` 的角度以 0.1° 為單位（讀取 ÷10、寫入 ×10），隱藏的符號庫文字不畫；標籤與文字的 `justify` 已是畫面上的對齊，180°／270° 不再左右翻轉；字寬改用 KiCad 筆畫字型實測擬合的字寬表；支援 `~{}` 上劃線（`_{}`／`^{}` 以一般文字顯示）。 | 修正「部分文字方向錯誤」。修正前語料 49,435 段文字有 50 處方向不符；修正後 kit-dev、pic_programmer、video、complex_hierarchy、vme-wren、interf_u 共 31,283 段只剩 1 處；剩餘的位置差主要是腳位名稱的間距（約 1–2 mm）。 |
| D12A-17 | **進入階層圖紙**：選取工具下雙擊圖紙（KiCad 的 `enterSheet`）進入子圖；`Alt+Back` 回上層（`leaveSheet`）、`Alt+↑`（`up`）、`Alt+←／→` 前後導覽（`back`／`forward`，`SheetHistory`）。 | 與 KiCad 相同；原本只能從階層面板切換。 |
| D12A-18 | **符號編輯器改用 KiCad 框架**（`@webos/kicad-ui` 的 `symedit.ts`）：選單樹來自 `kicad10/symbol-editor.md`、三條工具列來自 KiCad 寫出的 `symbol_editor-toolbars.json`（上方工具列的 Unit／Body Style 選擇器是 CONTROL）、快捷鍵是 KiCad 預設。`ActionManager` 新增 `include`：符號編輯器與原理圖同屬 `eeschema` 範圍，但只登錄符號編輯器自己的動作（P＝Draw Pins；原理圖的 W、L、A… 在這裡沒有作用，與 KiCad 相同）。舊的中文工具列、自訂鍵（L／B／C／A／W／Z／T）移除。KiCad 的 Pin Table 與 Symbol Checker 是對話框，這裡也改成對話框（原本是畫布下方的分頁），表格中的修改立即套用、可復原。新增 KiCad 的 Draw Polygons（封閉多段線，預設填背景色）、Interactive Delete Tool、Show Pin Electrical Types、Show Hidden Fields、Export → View as PNG、Save All、Save Library As、Revert、Show Datasheet（只開 http(s) 連結）。 | 使用者要求介面接近 KiCad。測試確認選單路徑與動作都存在、選單上的鍵等於動作的預設鍵、工具列每個動作都有自繪圖示。 |
| D12A-19 | **可停靠面板 `Dock`**（`@webos/kicad-ui/dock.ts`，wxAUI 的簡化版）：面板停在畫布左側或右側、同側上下堆疊；標題列的 ⇄ 移到另一側、✕ 關閉（View → Panels 重開，勾選狀態由 Dock 決定）；拖曳或以方向鍵調整寬度（160–640 px）。版面依編輯器存在 `localStorage`（`webos.<app>.dock`，讀回時只接受已知面板與合法值；讀寫失敗時用預設）。不做浮動視窗與分頁停靠。原理圖（Properties、Hierarchy Navigator）與符號編輯器（Libraries、Properties）都改用它。 | KiCad 的面板可關閉、可移動；瀏覽器內以左右停靠涵蓋主要用法，浮動視窗在 iframe 內意義不大。 |
| D12A-20 | **右鍵選單以 AT-SPI 從 KiCad 10.0.8 實際讀出**：`scripts/kicad10-ui/ctxdemo.py` 為每種物件產生只含該物件的示範原理圖，`inside.sh` 的 `ctx` 逐一開啟 → Zoom to Objects → 在畫布中央按右鍵（空白區按角落）→ `menus.py popup` 讀出彈出選單，寫成 `kicad10/schematic-context-<種類>.md`。共 14 種：none、symbol、multi-unit-symbol、power-symbol、wire、bus、junction、no-connect、label、global-label、hierarchical-label、directive-label、text、sheet。 | 與選單列相同的做法（D12A-6），不手抄。繪圖工具進行中的右鍵選單尚未記錄，這時不顯示選單。 |
| D12A-21 | **右鍵選單由資料組成**（`kicad-ui/sch-context.ts`）：單一種類直接用記錄；多選時取各種類選單的交集（路徑相同才保留，再整理分隔線）；沒有記錄的種類用通用選單（`SCH_CONTEXT_GENERIC`）；單一單元的符號＝多單元選單去掉 Symbol Unit 與 Body Style（測試確認與 KiCad 記錄相同）。隨狀態變化的子選單（Symbol Unit、Body Style、Zoom、Grid）由 App 產生 `DynamicItem`，Symbol Unit 的格式以 `unitSubmenu(5, {1})` 對照記錄測試。選單項目 → 動作用路徑對照表 `SCH_CONTEXT_ACTIONS`，未實作的項目顯示但停用（D12A-13）。`MenuBar` 與 `ContextMenu` 共用彈出選單引擎 `MenuPopups`（`popup.ts`）。 | 選單內容與 KiCad 一致且可隨記錄更新。尚未支援：Edit with Symbol Editor（KiCad 會把原理圖中的符號複本來回同步，需要 App 間通訊）、Change／Update Symbol、Autoplace Fields、Grouping、Slice、Assign Netclass、Find in Net Navigator、Place Pins from Sheet、Autoplace All Sheet Pins、Paste Special、Change to Text Box、Select/Expand Connection、Grid Origin、Unfold from Bus。 |
| D12A-22 | **右鍵與移動的操作比照 KiCad**：右鍵先選取游標下的物件（空白處則清除選取）再開選單；右鍵拖曳超過 4 px 是平移、不開選單；選單開啟時在選單外按一下只關閉選單、不作用到畫布；Move（M）與 Drag（G）是「黏著」移動——選取的物件跟著游標、按一下放下、Esc 取消，Drag 會拉動相連的導線；Duplicate（Ctrl+D）與 Paste 之後直接進入移動，Esc 連同複製／貼上一起復原。符號與圖紙在本體框內任一點都能點中（原本只有外框線）。 | 使用者要求接近 KiCad。`Interaction.startMove`／`commitMove`，測試涵蓋 Move 與 Drag 的差異、複製後取消、格點吸附。 |
| D12A-23 | **剪貼簿用 KiCad 的格式**：複製寫出 `(lib_symbols …)` 加物件本身（S-expression 文字），同時放進系統剪貼簿與 App 內部；貼上先讀系統剪貼簿（瀏覽器不允許時用內部的）。貼上的物件換新 UUID、符號實例改到目前圖紙的路徑、與既有參考編號衝突的改用最小未用的編號；圖紙只接受本專案已載入的子圖檔案。 | 可與 KiCad 互相複製貼上文字。行為對應 KiCad 預設的 Paste（唯一參考編號），Paste Special 的其他模式尚未支援。 |
| D12A-24 | **狀態列的縮放 Z 換算成 KiCad 的數值**：Z＝畫面 px/mm ÷ 3.574（在 KiCad 10 實測 Z 1.00 時 1 mm＝3.574 px）；右鍵選單的 Zoom 子選單（21 個預設值 0.05～100）與 Grid 子選單（100／50／25／10 mil）來自記錄，勾選最接近目前值的項目（Zoom 以對數距離）。 | 讓 Zoom 子選單與狀態列的數值和 KiCad 相同。 |
| D12A-25 | **部署時自動下載 KiCad 官方函式庫**（使用者要求，取代 PLAN §6-2 的「使用者選擇是否下載」）：新指令 `kicad-libs`（`internal/kicadlib`）由 compose 的一次性服務 `kicad-libs` 在 `docker compose up -d` 時執行（systemd 部署：`webos-kicad-libs.service`）。從 `gitlab.com/kicad/libraries` 下載 `WEBOS_KICAD_LIBS_VERSION`（預設 10.0.8，與映像中的 kicad-cli 相同）的 tag 壓縮檔，`WEBOS_KICAD_LIBS` 選擇部分（預設 symbols,footprints；`all` 另含數 GB 的 3D 模型；`none` 關閉）。放在 `data/kicad/`，配置同 KiCad 的 `/usr/share/kicad`：KiCad 10 的符號 repo 是每個符號一個檔（`.kicad_symdir`），依 `tools/kicad_lib_pack.py` 的規則合併成 `<庫>.kicad_sym` 並改寫 `sym-lib-table`；與 `kicad/kicad:10.0.8` 映像中安裝的 223 個符號庫、封裝、兩個庫表逐位元組相同。`.webos/manifest.json` 記錄版本與 SHA-256，已是指定版本的部分不重新下載（第二次執行 0.02 秒）。 | 下載而非放進映像：映像不散佈 CC-BY-SA 內容、slim 映像也能用、換版本不必重建映像。一次性服務不擋 Gateway 啟動，失敗重試 3 次。解壓只接受單一頂層目錄、拒絕路徑穿越與絕對路徑（視為竄改，整個失敗）、只留下函式庫檔案與 `LICENSE.md`、有總量與檔案數上限；暫存與鎖檔用 VFS 的暫存前綴（使用者看不到）；換新版時頂層目錄以 rename 整個替換，不動 volume 根目錄（fs-service 開著的 `os.Root` 仍有效）。`data/kicad/` 不備份（可重新下載）。 |
| D12A-26 | **官方函式庫在 WebOS 中是唯讀的 `kicad:` 磁碟**（預設 volume，`read_groups: [users, admin]`、沒有寫入群組）。原理圖編輯器把 `${KICAD10_SYMBOL_DIR}`／`${KICAD10_FOOTPRINT_DIR}`／`${KICAD10_3DMODEL_DIR}`／`${KICAD10_TEMPLATE_DIR}` 解析到 `kicad:/symbols` 等，全域庫表用 `kicad:/template/sym-lib-table`（KiCad 第一次執行時從 template 複製的那份，目前所有使用者共用）；專案庫表的同名項目優先（與 KiCad 相同）。官方庫有 2 萬多個符號、222 MB，所以 `kicad-libs` 另產生索引 `kicad:/.webos/symbols-index.json`（3 MB：每個符號的名稱、說明、關鍵字、單元數、是否電源符號；衍生符號繼承父符號的單元數），符號選擇器從索引列出與搜尋（每個詞都要出現在名稱、說明或關鍵字中），選用時才載入該庫並展開 `extends`。ERC 的庫名檢查也納入全域庫表。 | 不必在瀏覽器下載整個官方庫。個人的全域庫表（Preferences → Manage Symbol Libraries）尚未實作。Place Power（P）仍用內建的電源符號，之後改為從 `power` 庫選擇。 |
| D12A-27 | **原理圖編輯器只登錄自己的動作**（`eeschemaIncludes`）：模擬器（`eeschema.Simulation.*`、`Simulator.*`）與符號編輯器（`SymbolLibraryControl.*`、`SymbolDrawing.*`、`PinEditing.*`）的動作雖然也在 `eeschema` 範圍，但在 KiCad 中只屬於各自的視窗。 | 修正：原本內層範圍的 Save Workbook 蓋掉 `common.Control.save`，原理圖中按 Ctrl+S 不會存檔（Ctrl+O／Ctrl+N／Ctrl+Shift+S 同樣），R 也與 Run Simulation 重複。測試確認 Ctrl+S 執行 Save，且選單與工具列沒有用到被排除的動作。 |
| D12A-28 | **Close（Ctrl+W）與 Quit（Ctrl+Q）是固定鍵**：KiCad 的 Close／Quit 是 wx 的標準選單項目，不在 `user.hotkeys`（Quit 的動作 `common.Control.quit` 在檔案中沒有鍵；Close 沒有動作名稱，WebOS 取名 `common.Control.close`）。`Shortcuts` 的 `ShortcutDef` 新增 `fixed`（一律生效、不可自訂、不寫進 `user.hotkeys`；是保留鍵時一樣產生替代鍵）與 `exported: false`（不是 KiCad 動作：匯出略過、匯入視為不認識、`setBinding` 丟出錯誤）。原理圖與符號編輯器的 Close、Quit 都關閉視窗（KiCad 在專案管理員底下開啟時 File 選單是 Close，獨立執行時是 Quit）。`kicad10/custom.hotkeys` 與 `default.hotkeys` 改由 `scripts/kicad10-ui/hotkeys.sh` 讓 KiCad 10.0.8 自己寫出（事先放入 `custom-seed.hotkeys` 的 10 個自訂值：兩組鍵、解除綁定、`Ctrl+Shift+=`、`Alt+PgDn`、`Shift+Tab`、Quit 的自訂鍵…）。 | 原本 Ctrl+Q 只顯示在選單上、按鍵沒有分派，Close 完全沒有。PARITY §3.4 要求以「KiCad 匯出的自訂 `user.hotkeys`」做往返測試：KiCad 保留了全部自訂值，匯入後匯出逐位元組相同。美式鍵盤的 `Ctrl+Shift+=` 產生 `+`，與 `Ctrl++` 是同一個按鍵，依既有規則以產生的字元優先。 |
| D12A-29 | **快捷鍵逐列驗收**：`KICAD10_HOTKEYS.md` 加上「動作名稱」欄（同鍵同範圍有多個動作時依英文名稱指定）；`kicad-ui.test.ts` 逐列確認動作存在、預設鍵相同、範圍正確，並在原理圖與符號編輯器的實際設定中以美式鍵盤按下每列的鍵（保留鍵另按替代鍵），確認分派到該列的動作。被編輯器自己的動作蓋掉的共用鍵逐條列在測試中（原理圖 `H`、`Ctrl+L`、`Alt+3`；符號編輯器 `Ctrl+N`、`Ctrl+Shift+S`；`End` 的 Double-click／Finish），都與 KiCad 錄下的選單一致。 | 改一個鍵或動作的登錄方式，測試就會指出哪一列不再相符。 |
| D12A-30 | **瀏覽器實測用 Playwright 腳本＋`kicad-action` 事件**：`ActionManager` 每次分派動作時在 window 送出 `kicad-action`（`{ id, via, ran }`，App 不依賴它）；`scripts/e2e/kicad-hotkeys.cjs` 在桌面中開啟原理圖與符號編輯器，逐一按下「攔截」鍵，確認送達、`preventDefault()`、觸發的動作，以及桌面與 App 沒有重新載入、換頁、捲動、新分頁、對話框、焦點跑出 App；另在空白頁對全部 48 個「攔截」鍵做按鍵層實測。Playwright 不是專案相依（與 D14M-16 相同）。結果回寫 `KICAD10_HOTKEYS.md` §5（攔截 ✓／攔截 ✓鍵）。 | Chromium 147、Firefox 148 全部通過。限制：headless 瀏覽器與 Playwright 注入的按鍵不經過瀏覽器介面層的快捷鍵（對照組中 F5、Ctrl+P、Alt+← 都不會作用），所以這類鍵能否被攔下仍以瀏覽器「先交給網頁」的規則為準，已在該節寫明並列出建議手動確認的鍵。 |
| D12A-31 | **`docs/KICAD10_STATUS.md`**：§1 依 PARITY §1–§4 逐項人工維護；§2 的選單項目由 `kicad-ui/status.test.ts` 產生（13 個視窗＋原理圖右鍵選單的聯集，約 1,300 項），App 實作的動作取 App 原始碼中出現的 KiCad 動作名稱字串（App 以字面字串接上動作；測試抽樣確認迴圈與對照表都有算到）。§2 的 🔶＝已接上動作、App 有實作，✅ 留給該 Phase 驗收；🚫 也用於使用者決定不做的項目（例如繁中選單）。 | PARITY §5 要求「細分到選單項目」；手寫 1,300 列無法維持正確，自動產生並由測試守住同步。 |
| D12A-32 | **並排截圖比對找到的差異（PARITY §5 第 3 項）**：KiCad 10.0.8 的畫面以 Xvfb＋ImageMagick 截取，與 WebOS 同尺寸並排。修正：(1) 原理圖開檔、換頁與 Zoom to Fit（`Home`）改為整張圖紙、縮放再除以 1.1（KiCad 截圖實測：1023×758 px 的畫布上 A4 畫成 930×658 px），Zoom to Objects（`Ctrl+Home`）才是全部物件——原本兩者都是全部物件；(2) Hierarchy Navigator 的項目改為 KiCad 的格式「名稱 (page N)」，根圖紙用不含副檔名的檔名；(3) 符號編輯器預設單位改為 mils（與 KiCad 相同），狀態列的格點選單依單位顯示（50 mil）。 | 截圖交使用者確認；WebOS 目前沒有深色主題（`settings/theme.ts` 只有 gl-demo 使用），所以只有淺色一組。其餘差異（圖框的參考格與完整標題欄、選取過濾器面板、屬性面板的內容、狀態列欄位）列在 `KICAD10_STATUS.md`。 |
| D12A-33 | **視窗標題照 KiCad 10.0.8 的實際格式**（`kicad-ui/title.ts`），格式由 `scripts/kicad10-ui/titles.sh` 讓 KiCad 自己在各狀態下開啟後讀出標題（`kicad10/titles.tsv`），測試逐一比對：專案管理器 `<專案> — KiCad 10.0`（目錄不可寫加 ` [Read Only]`，沒有專案時 `[no project loaded]`）；原理圖 `[*]<目前圖紙的檔名> [<根檔名>/<圖紙名>/…] [Read Only] [Unsaved] — Schematic Editor`（路徑與檔名相同時——根圖紙——不加中括號；`*` 表示整份原理圖有未存的修改）；符號編輯器 `[*]<庫>:<符號> — Symbol Editor`（`[no symbol loaded]`、` [Read Only Library]`）。WebOS 的「唯讀」＝檔案位於使用者沒有寫入權的 volume（`webos.fs.volumes()`）。 | PARITY §2.1。原本是 WebOS 自己的格式（「原理圖編輯器 — 檔名」）。符號編輯器的 `*` 依整個庫是否修改（WebOS 以庫為單位記錄修改；KiCad 依符號），標題在只有其他符號被修改時與 KiCad 不同，列在 STATUS。 |
| D12A-34 | **EDA 全螢幕＋Keyboard Lock**（PARITY §3.3 第 1 項）：宣告 `keyboardLock` 的 App（KiCad、原理圖、符號編輯器）在標題列多一個 ⛶，視窗選單也有「EDA 全螢幕（鎖定鍵盤）」。殼層把該視窗的 `.win` 元素 `requestFullscreen()` 後呼叫 `navigator.keyboard.lock()`（Chromium；`web/src/fullscreen.ts`），以新的 SDK 事件 `window`（`{ fullscreen, keyboardLocked }`）通知 App；App 的 `ActionManager.setKeyboardLocked(true)` 後 Ctrl+W、Ctrl+N 等保留鍵直接分派、不再產生替代鍵。按住 Esc 離開（瀏覽器的規則）；短按 Esc 仍是 KiCad 的取消。Firefox／Safari 沒有 Keyboard Lock：只有全螢幕，保留鍵仍用替代鍵。視窗關閉時離開全螢幕，焦點交給下一個視窗。第一次開啟這些 App 時提示一次。**真實按鍵驗收**：`scripts/e2e/kicad-realkeys.cjs` 在 Xvfb 上的有視窗瀏覽器中以 xdotool（X 伺服器的 XTEST）按鍵，按鍵走與使用者相同的瀏覽器快捷鍵處理。 | Chromium 147：一般視窗 39/39 個攔截鍵觸發 KiCad 動作且沒有瀏覽器副作用、對照組 2/2（空白分頁的 F5 真的重新載入、Alt+← 真的回上一頁）、全螢幕 5/5（Ctrl+N、Esc、F5、Ctrl+W 關掉的是 WebOS 視窗）；Firefox 148：39/39、2/2、3/3。補上 D12A-30 headless 驗不到的 F5、Ctrl+P、Ctrl+F、Ctrl+L、Alt+←（`KICAD10_HOTKEYS.md` §5.1）。 |
| D12A-35 | **快捷鍵設定頁（PARITY §3.2）**：Preferences → Preferences…（Ctrl+,）的 Hotkeys 頁與 Help → List Hotkeys（Ctrl+F1）照 KiCad 10.0.8：篩選框、Command／Hotkey／Alternate／Description 四欄、依區段（3D Viewer、Common、Schematic Editor、Gerber Viewer、PCB Editor、Drawing Sheet Editor、Gestures）分組；雙擊開 Set Hotkey（按下新鍵、Esc 取消、Clear assigned hotkey）；指定的鍵在同一區段或 Common 已有指令使用時問「Hotkey conflict」（KiCad 10 兩個綁定都保留）；右鍵選單 Edit…／Edit Alternate...／Undo Changes／Clear Assigned Hotkey／Clear Assigned Alternate／Restore Defaults；Undo All Changes、Import Hotkeys...（KiCad 的 `user.hotkeys`）、Reset Hotkeys to Defaults；按 OK 才生效。**資料取自 KiCad 本身**：`scripts/kicad10-ui/actions.sh` 給每個動作一組獨特的（主要鍵、替代鍵）寫進 `user.hotkeys`，開啟清單後從 AT-SPI 讀出每列並以按鍵反查動作，得到全部 864 個動作的區段、名稱與說明（`kicad10/actions.tsv`；806 個列在清單中）、唯讀列與右鍵選單；左側頁面樹不在 AT-SPI 中，由截圖抄錄。篩選只比對名稱與按鍵（KiCad 輸入 save 時不列出說明含 save 的 Open Workbook）。**自訂值存在使用者設定**（`kicad.hotkeys`，與殼層共用 localStorage 的同一份）：App 改用使用者專屬的 `Settings`（`apps/shared/user-settings.ts`），設定頁的 864 個動作與編輯器的 `ActionManager` 共用同一個設定鍵（`Shortcuts` 新增 `overridesKey`），原理圖與符號編輯器（及其他已開的視窗）立即套用。 | 其他頁面在頁面樹中顯示，內容標示「尚未支援」；Open Preferences Directory 停用（WebOS 沒有對應的資料夾）。偏好設定第一次開在 Hotkeys 頁（KiCad 開在 Common，但其他頁尚未支援），之後記住上次的頁面。衝突訊息中的指令名稱用選單文字（`Open...`，與 KiCad 相同），不在選單中的動作用清單名稱。 |
| D12A-36 | **Properties 面板照 KiCad 10.0.8**（原理圖與符號編輯器）：KiCad 的面板是 wxPropertyGrid，不在 AT-SPI 中，所以由截圖抄錄（`scripts/kicad10-ui/properties/` 在輔助映像中開啟示範檔、選取每種物件後截圖；抄錄結果 `kicad-ui/kicad10/panels/properties.md`）。共用元件 `kicad-ui/property-grid.ts`：上方一行標題（物件種類、`No objects selected`、`N objects selected`），可收合的粗體分組，名稱／值兩欄與可拖曳的分隔線；勾選框直接切換，其他值點一下就地編輯（Enter／離開欄位套用、Esc 取消），choice 用下拉選單，顏色用色塊；長度依目前單位顯示並帶單位文字（`3950 mils`），輸入可帶 mm／mil／in。多選只留所有物件共有的列（名稱與型別相同；choice 的選項也要相同），值不同時顯示 `<...>`，修改套用到全部且只算一步復原。原理圖：符號、圖紙、導線／匯流排／圖形線段、接點、wire entry、不連接旗標、四種標籤、文字（`apps/schematic/props.ts`）；符號的 Orientation／Mirror 依 KiCad 的表示法寫回 `(at … angle)` 與 `(mirror)`（X＋Y 鏡射寫成轉 180°），欄位隨符號一起轉。符號編輯器：沒有選取時顯示符號本身（Fields、Symbol Definition、Pin Display、Attributes、Units and Body Styles），腳位、矩形、圓、弧、多邊形、文字、文字框（`apps/symbol-editor/props.ts`）；顯示的 Y 是檔案的 −Y、弧的 Start／End 與檔案相反（與 KiCad 相同）。 | 使用者要求「properties 頁面做的跟 KiCad 一樣」。面板文字用 KiCad 英文（與選單相同，D12A-10）。未做：文字框、矩形、圖片、表格在原理圖只有標題；符號編輯器的 Corner Radius、Private 唯讀；選取欄位時的列未錄。 |
| D12A-37 | **放置時的對話框**：KiCad 放標籤、文字時點下位置後先開對話框輸入內容，放電源符號時先開 Choose Power Symbol。原理圖原本在右側「參數」分頁預先填文字；改為在放置時開 `Label Properties`／`Global Label Properties`／`Hierarchical Label Properties`（含 Shape）／`Directive Label Properties`／`Text Properties`，圖紙在拉出第二個角時開 `Sheet Properties`（名稱與檔名），電源符號工具開始時開 `Choose Power Symbol`；Cancel 或 Esc 不放置並回到選取工具。對話框在 `pointerup` 之後才開（在 `pointerdown` 開的話，瀏覽器的預設動作會把焦點拉回畫布）。 | 右側的「參數／屬性／ERC」分頁因此移除：KiCad 沒有工具參數面板，屬性改為左側的 Properties 停靠面板（與 KiCad 的預設位置相同）。對話框只有基本欄位，標題與欄位名稱用 KiCad 英文。 |
| D12A-38 | **ERC 改為非強制回應的 `Electrical Rules Checker` 視窗**（Inspect → Electrical Rules Checker）：視窗開著時仍可操作畫布與快捷鍵，點結果列跳到該位置，Esc 或 Close 關閉。 | 原本在右側分頁。KiCad 的 ERC 也是非強制回應的對話框；內容（訊息、整理接點）沿用原本的 WebOS 版面，KiCad 的 Violations／Ignored Tests 分頁與 Pin conflicts map 未做。 |
| D12A-39 | **符號編輯器的舊側欄改為 File → Symbol Properties 對話框**（`Library Symbol Properties`）：單元、De Morgan、旗標、欄位表（新增、刪除、顯示）移到對話框，停靠區的 Properties 面板改用 D12A-36 的屬性面板。 | KiCad 的這些設定在 Symbol Properties 對話框。對話框內容仍是 WebOS 原本的版面與文字。 |
| D12A-40 | **游標十字改為黑色**：KiCad 預設的小十字（截圖量得 rgb(15,15,15)、1 px、中心 ±40 px），選取工具時 50% 透明；原理圖與符號編輯器都改。 | 使用者要求。KiCad 偏好設定中的全視窗十字、45° 十字未做。 |
| D12A-41 | **KiCad 對話框框架（PARITY §2.3）以 KiCad 10.0.8 的實測為準**：wxGTK 的對話框在 AT-SPI 中（wxPropertyGrid 不在），`menus.py tree <標題>` 讀出每個控制項的角色、名稱、值、狀態與相對於對話框的位置；下拉選單的選項要點開後才出現，由 `combos.py` 逐一點開讀出。`scripts/kicad10-ui/dialogs/` 記錄原理圖 19 種選取的對話框（`kicad10/dialogs/schematic/*.txt`）與行為（`behave.sh`、`behave2.sh`，人工整理在 `kicad10/dialogs/behavior.md`）。共用框架 `kicad-ui/dialog.ts`：`KiDialog`（可拖曳標題列、右下 [其他按鈕] [Cancel] [OK]、左下資訊列；OK 是預設按鈕，Enter＝OK、Esc＝Cancel；開啟時焦點在第一個文字欄位並選取內容）、版面元件（有標題的框、表單格、分頁、Formatting 工具列）、控制項（文字、數值、下拉、可輸入下拉、三態勾選框、選項、顏色、切換鈕）、欄位表 `FieldsGrid`（Name／Value／Show／Show Name／H Align／V Align／Italic／Bold，+ ↑ ↓ 🗑）。**數值欄位**（`unit-expr.ts`）：離開欄位或 Enter 時計算 `+ - * /`、括號、正負號、`,` 小數點，數字後可接 `mm`／`mil`／`in`／`"`，結果以欄位單位顯示（最多 10 位有效數字）；`2^3`、`1e2`、`mils`、除以 0 等 KiCad 不接受的寫法原樣保留並視為不修改（29 種輸入逐一與 KiCad 比對，`dialog.test.ts`）。**多選**：值不同的欄位顯示 `-- leave unchanged --`，下拉多一個 `Leave unchanged`，勾選框三態；沒改的值不寫回。**【v10】對話框內復原**（`dialog-undo.ts`）：Ctrl+Z／Ctrl+Y／Ctrl+Shift+Z 跨控制項依修改先後，文字逐字一步、數值離開欄位一步、勾選與選項每次一步，焦點不動。 | 使用者要求先做對話框框架。對話框標題、欄位名稱、按鈕用 KiCad 英文（與選單相同，D12A-10），尚未支援的控制項顯示但停用並提示「尚未支援」。差異：KiCad 復原 Shape 選項時畫面不變（但用掉一步），WebOS 會改回去；顏色選擇是簡化的彈出框（顏色＋不透明度＋Clear），不是 KiCad 的色彩選擇對話框。 |
| D12A-42 | **原理圖的屬性對話框（E、Properties…）改用 KiCad 版面**（`apps/schematic/dialogs.ts`）：依選取決定對話框——導線／匯流排／wire entry（可含接點）→ `Wire & Bus Properties`、只有接點 → `Junction Properties`（含 Default 按鈕）、圖形線段 → `Line Properties`、矩形／圓／弧／多邊形 → `Graphic Properties`、四種標籤 → `Label`／`Global Label`／`Hierarchical Label Properties`（全域與階層含 Shape、Sheet References 列）、`Directive Label Properties`、文字與文字框 → `Text`／`Text Box Properties`、圖紙 → `Sheet Properties`（欄位表、頁碼、屬性、邊框與填色、Hierarchical path）、符號 → `Symbol Properties`（欄位表、Unit／Body style／Angle／Mirror、Show pin numbers／names、屬性、Library link）。其他組合（例如符號＋導線）沒有對話框，與 KiCad 相同。按 OK 時所有修改是一個復原步驟，只寫回改過的值（沒改時檔案逐位元組不變，`dialogs.test.ts`）。 | 取代原本的 WebOS 對話框。尚未支援（顯示但停用）：Symbol Properties 的 Pin Functions、Embedded Files 分頁與 Update／Change／Edit Symbol、Edit Library Symbol、Simulation Model 按鈕；Graphic 與 Text Box 的 Border 勾選框；Global Label 的 Auto；Syntax help 視窗。 |
| D12A-43 | **放置標籤與文字是一個復原步驟**：點下位置後先以 `history.begin()` 放入物件，再開它的屬性對話框（D12A-42 的同一個對話框，取代 D12A-37 的簡化版）；OK 且內容不是空的（Directive Label 可以空）→ `commit()`，Cancel／Esc → `rollback()`，物件消失、工具保持（可以繼續點下一個位置，再按 Esc 回到選取工具）。圖紙名稱與檔名、Choose Power Symbol 沿用 D12A-37。 | KiCad 的做法：放置是一步，取消就像沒放過。瀏覽器實測：L → 點 → `Label Properties` → OK 放置、一次 Ctrl+Z 收回；Cancel 不留下物件。 |
| D12A-44 | **符號編輯器的對話框改用 KiCad 版面**（`apps/symbol-editor/dialogs.ts`，錄製 `kicad10/dialogs/symbol-editor/`）：E 與雙擊——腳位 → `Pin Properties`（Electrical type／Graphic style／Orientation 帶圖示、Common to all units／body styles、Visible、即時預覽、可收合的 Alternate pin function definitions 表）、矩形／圓／弧／多邊形 → `Graphic Properties`（Fill Style 四個選項，Fill with 帶色塊）、文字 → `Text Properties`、文字框 → `Text Box Properties`；沒有選取時 E、雙擊空白處、File → Symbol Properties → `Library Symbol Properties`（General、Units & Body Styles、Footprint Filters、Pin Connections 四頁可用，Embedded Files、Custom body styles、跳線腳位組、Edit Simulation Model、Derive from symbol 停用並標「尚未支援」）；選多個時 E 顯示 Properties 面板。放置腳位與文字照 D12A-43：先放入、開對話框，OK 才放置（一個復原步驟），新腳位名稱編號空白、Input、100 mils（KiCad 10.0.8 的預設），文字空白則不放置。按 OK 但沒有任何改變時不產生復原步驟。D12A-39 的舊對話框（符號操作按鈕）移除：複製、更名、衍生、刪除、Cut／Copy／Paste Symbol 改在函式庫樹的右鍵選單（內容照 KiCad 錄製；衍生符號多一個 Flatten Symbol），跨庫移動用 Cut＋Paste Symbol 或拖放；WebOS 的「加入庫表…」移到 Libraries 面板上方。對話框的共用部分（線型、欄位表、Formatting 列）抽到 `apps/shared/kicad-dialogs.ts`；框架新增 `SpinCtrl`、`TableGrid`、`collapsible`、`RadioCtrl.option()`，腳位圖示 `kicad-ui/pin-icons.ts` 為自繪近似。 | KiCad 的符號操作在函式庫樹，不在 Symbol Properties 對話框；E 沒有選取時開 Library Symbol Properties 由錄製確認（`none.txt`）。Flatten Symbol 的位置沒有錄到（錄製用的符號不是衍生的）。瀏覽器實測（WebOS 外以 `?sample=1` 開啟）：雙擊腳位改名 → OK → 一次 Ctrl+Z 還原；放置腳位、文字的 OK／Cancel；單元數 4→5 → OK → Ctrl+Z；函式庫樹 Copy＋Paste、Duplicate；在對話框改符號名稱。 |
| D12A-45 | **VFS 檔案對話框照 KiCad（GTK 檔案選擇器）**（`kicad-ui/file-dialog.ts`，錄製 `kicad10/dialogs/file/`）：左側 Places（Home＝`user:/`、目前專案資料夾、其他磁碟區）、路徑列（往上層時保留較深的路徑段）、Name／Size／Type／Modified 四欄可排序（大小照 g_format_size，時間照 GTK：今天 HH:MM、Yesterday、星期、日 月、日 月 年）、下方附加選項與檔案類型下拉。開啟：Ctrl+L 或直接打字切到位置欄（Esc 先關位置欄）；存檔：Name 欄預選主檔名、Create Folder、切換檔案類型換副檔名、沒有副檔名自動補上、已存在時出 GTK 的覆寫確認（Cancel／Replace，文字照錄製）。使用處：符號編輯器 New Library（`New Symbol Library`，加到專案庫表）、Add Library（`Add Symbol Library`；WebOS 多一個 sym-lib-table 類型可開整個庫表）、Save Library As（四個庫表選項）；原理圖 File → Open（`Open Schematic`，三個類型；.sch 舊格式提示不支援；換開新視窗並關閉目前視窗）、File → Save As（`Schematic Files`；Create a new project for this schematic 勾選時寫 `<名稱>.kicad_pro`；子圖只支援 Copy internal subsheets only，另兩個選項停用並標「尚未支援」，專案資料夾外的子圖拒絕另存），選擇符號的「加入符號庫」。全域庫表是唯讀的 KiCad 官方庫，「加到全域庫表」停用。 | 取代以文字框輸入路徑。版面與文字由 AT-SPI 錄製確認（1098×847、Places 156px、欄寬 80／49／78）；Recent、Trash、Other Locations 等 GTK 位置沒有對應的 VFS，省略。瀏覽器實測：符號編輯器（`?sample=1`，記憶體中的 user 磁碟區）建立新庫並寫入專案 sym-lib-table、類型篩選、Ctrl+L、覆寫確認、建立資料夾；原理圖示範模式 Open／Save As（記憶體中的 demo 磁碟區）。 |
| D12A-46 | **Choose Symbol／Choose Power Symbol 照 KiCad**（`apps/schematic/chooser.ts`、`chooser-model.ts`，錄製 `kicad10/dialogs/chooser/`）：取代原本的簡單清單。882 寬；左欄搜尋列（放大鏡、清除鈕、齒輪選單 Sort by Best Match／Sort Alphabetically／Expand All／Collapse All）、Item／Description 兩欄的函式庫樹（虛擬捲動，2.3 萬個符號）、詳細資訊（名稱、Derived from、說明、Keywords、欄位表：Reference 是「前綴?」多單元加單元字母，Value 與 `ki_` 屬性不列，Datasheet 是連結）；右欄符號預覽（只含該符號的暫時原理圖，Reference 只顯示前綴，固定螢幕線寬）、預設封裝下拉與封裝預覽；下方 Place repeated copies、Place all units（勾選狀態存在 localStorage）。樹的最上面是 `-- Recently Used --`（最近 10 個，存 localStorage；開啟時預先選取最近一個）與 `-- Already Placed --`（設計中所有圖紙的符號，含只嵌入在原理圖中的），沒有搜尋時一定顯示；搜尋時只留符合的庫與符號並展開、選最符合的一個；衍生符號斜體；多單元符號可展開為 `Unit A`…（照 KiCad 原始碼，錄製時點不開）。電源版只列電源符號、沒有封裝區、詳細資訊橫跨整個寬度；沒有官方庫時用內建的 GND、VCC 等。放置流程照 KiCad：選符號列＋Place all units 時依序放下每個單元；Place repeated copies 時一直放同一個；都沒有時放一個後清除，下次點畫布重新開選擇器；取消就結束工具。原本「加入符號庫檔」按鈕移除（KiCad 沒有；改用符號編輯器的 Add Library 加到專案庫表）。符號索引 format 2 多記衍生來源（`e`），kicad-libs 下次執行時重建。 | 封裝預覽（需要封裝繪製）、封裝下拉中其他符合 Footprint Filters 的封裝、body style 選擇未做；Recently Used 的數量沒有錄到。瀏覽器實測（示範模式）：Already Placed、搜尋、預覽、Enter 選定後放置、放完再點畫布重開、Choose Power Symbol、Recently Used 預先選取、齒輪選單。 |
| D12A-47 | **View 選單的顯示開關與縮放、Inspect 的上／下一個標記**：Show Hidden Pins、Show Hidden Fields（隱藏的項目以 KiCad 預設配色的 Hidden items 顏色 rgb(94,194,194) 畫出，`sch-tools` 的 `RenderOptions.showHiddenPins／showHiddenFields`）、Show Directive Labels、Show ERC Errors／Warnings／Exclusions（錯誤紅、警告橘，KiCad 預設配色）；預設值照 KiCad 的 EESCHEMA_SETTINGS（只有 Directive Labels、ERC Errors、ERC Warnings 開），存在 localStorage。Zoom to Selected Objects；Zoom to Selection Area（Ctrl+F5，拖曳範圍放大，Esc 結束）；Inspect → Previous／Next Marker 依 ERC 結果的順序跳到看得到的標記（換頁、置中、狀態列顯示說明）。 | 錄製的選單在剛開啟、未載入文件時勾選狀態全是 ☐（wx 在開選單時才更新），預設值改照 KiCad 原始碼。Mark items excluded from simulation、Show OP Voltages／Currents（需要模擬器）、Show Pin Alternate Icons、Exclude Marker 未做（顯示停用）。瀏覽器實測：顯示隱藏欄位、Ctrl+F5 拖曳放大、執行 ERC 後 Next Marker。 |
| D12A-48 | **Place 選單的圖形繪製**：Draw Lines、Rectangles、Circles、Arcs、Bezier Curve、Text Boxes、Tables、Place Images。點擊流程與檔案格式照 KiCad 10.0.8 的錄製（`kicad10/dialogs/draw/`）：線段每段一個兩點 `polyline`、直角連接；弧以三點決定（第三點在弦上時用 KiCad 預設的 90° 弧）；曲線點擊順序 起點→終點→兩個控制點；文字框、表格拉完後開屬性對話框，Cancel 收回（一個復原步驟）；表格預設格子 22.86 × 2.54 mm；新增 Table Properties 對話框（格子內容、外框與分隔線的 Width／Color／Style）；圖片存 base64 PNG（76 字元一段，非 PNG 在瀏覽器中重新編碼），大小＝像素 ÷ 300 PPI。文字、文字框、圖形的預設顏色改為 KiCad 的 Notes rgb(0,0,194)。雙擊物件開它的屬性對話框（KiCad 的行為）。 | 表格與圖片旋轉／鏡射時只移動中心（KiCad 可旋轉表格，WebOS 未做）。圖片沒有 Image Properties 對話框（縮放只能保留檔案中的 scale）、放置時沒有跟著游標的預覽；表格不支援合併儲存格與調整欄寬（讀檔時保留）。示範模式的 Place Images 用瀏覽器的檔案選擇。瀏覽器實測：各工具繪製、表格對話框、圖片放置與選取、雙擊開屬性。 |
| D12A-49 | **自動儲存、專案備份、外部改動**（原理圖與符號編輯器，`kicad-ui/autosave.ts`＋`apps/shared/save-guard.ts`）：有未儲存變更超過間隔（預設 120 秒，0 關閉）就寫回原檔，進行中的工具、拖曳或開著的對話框期間延後；檔案被別人改過或在唯讀磁碟時不自動寫入。每次儲存後依 KiCad 的規則備份到 `<專案>-backups/<專案>-日期_時間.zip`（最短間隔 300 秒、最多 25 份、總量 100 MB；剛寫出的一份一定保留；專案放在磁碟區根目錄時只收根目錄的檔案）。開啟中的檔案每 5 秒與收到 `fs` 事件時比對修改時間與大小，改過就提示重新載入（重新載入清空復原歷史）；選取消後儲存時會再詢問。設定在 Preferences → Common（KiCad 在同一頁；該頁其他項目尚未支援）。KiCad 10 另有預設的「Incremental」備份格式，WebOS 只做 zip 格式。 | PLAN 規則 11 要自動儲存；KiCad 的自動儲存寫的是另一份回復檔，WebOS 沒有「程式當掉後回復」的流程，直接寫回原檔並靠備份與衝突偵測保護。 |
| D12A-50 | **尋找與搜尋照 KiCad**：Find／Find and Replace 是非強制回應對話框（`apps/schematic/find.ts`，欄位照 `kicad10/dialogs/find/`），F3／Shift+F3 沿用同一組條件，走到結尾先提示、再按一次繞回；取代參考編號要勾「Replace matches in reference designators」。搜尋面板（Ctrl+G）停在畫布下方（`kicad-ui/search-pane.ts`），分頁 Symbols／Power／Text／Labels／Groups、欄位照 KiCad 截圖，單擊跳到並選取、雙擊開屬性；`Ctrl+Shift+F3` 走 ERC 標記。取代 Phase 13 的中文搜尋對話框（不再能依欄位種類勾選，KiCad 沒有這個選項）。 | 使用者要求與 KiCad 介面一致（PARITY §2）。 |
| D12A-51 | **訊息面板與狀態列照 KiCad**：面板欄位依 `kicad10/panels/messages.md`（`apps/schematic/msg-panel.ts`）；狀態列 `Z`、`X Y`、`dx dy dist`、`grid`、單位、進行中的工具，座標是吸附到格點後的游標。最左保留 WebOS 的操作訊息欄；符號編輯器保留狀態列上的 Grid 下拉選單。查不到的值（自訂網路類別）不顯示該欄，不填預設值。 | KiCad 用 infobar 與工具提示顯示的訊息，WebOS 目前放在狀態列。 |
| D12A-52 | **滑鼠與觸控板照 KiCad**（`kicad-ui/mouse-prefs.ts`，原理圖與符號編輯器共用）：選項與預設值照 KiCad 10.0.8 的偏好設定頁；左鍵拖曳預設改為 KiCad 的「拖已選取的物件，否則框選」（原本按到物件就能直接拖走）。瀏覽器把觸控板雙指縮放送成 `ctrlKey` 的滾輪事件：鍵盤 Ctrl 沒按著時一律當縮放。「Center and warp cursor on zoom」停用。 | 瀏覽器不允許程式移動游標（PARITY §6）。 |
| D12A-53 | **頁面設定與文字變數**（`sch-tools/page.ts`、`apps/schematic/page-dialog.ts`、`setup-dialog.ts`）：Page Settings 版面照 KiCad 10.0.8 錄製（`kicad10/dialogs/page/`）；紙張下拉項目順序與 KiCad 相同；Custom size 以 mils 輸入、檔案存 mm；Export to other sheets 只把勾選的欄位寫到專案的其他圖紙。圖框檔路徑存 `.kicad_pro` 的 `schematic.page_layout_descr_file`（`${KIPRJMOD}` 或相對專案資料夾），載入失敗改用內建圖框並提示。專案檔（圖框路徑、`text_variables`）的變更標為 `projectDirty`，儲存時一併寫出，但**不進復原歷史**。Schematic Setup 目前只做 Text Variables 頁，欄位名稱沒有對照 KiCad 錄製。 |
| D12A-54 | **庫表管理對話框**（`kicad-ui/libtable-dialog.ts`，版面照 `kicad10/dialogs/libtable/` 的錄製）：Global／Project 兩分頁、欄位 Enable、Show、Nickname、Library Path、Library Format、Options、Description。暱稱不可空白、重複或含冒號／空白，路徑不可空白，不合格時 OK 不關閉。儲存用 `LibTable.setEntries`，同名項目沿用原節點（未知欄位保留），改名視為新增。瀏覽器沒有 KiCad 的 `~/.config`，全域表改存 `user:/.config/kicad/10.0/sym-lib-table`，存在時取代官方範本（`kicad:/template/`，唯讀）；Reset Libraries 還原成範本。只有全域表與專案表都沒有項目且檔案本來不存在時才不寫檔。Migrate Libraries 不支援（只讀 KiCad 格式）。KiCad 在原理圖編輯器只有 Manage Symbol Libraries…（沒有 Footprint 選項），`fp-lib-table` 在 PCB 編輯器（Phase 15）處理。 |
| D12A-55 | **Paste Special、Schematic Setup 樹、內嵌檔案**：Paste Special 對話框照 `kicad10/dialogs/paste/` 錄製（Reference Designators 三選一＋Clear net assignments）；`pasteText(text, accept, mode)` 的 `unique`＝重複編號換新、`keep`＝原樣、`clear`＝`R?`。Clear net assignments 的語意沒有查證，不照猜測實作，停用。Schematic Setup 改成錄製的樹（General／Electrical Rules／Project／Schematic Data），只有 Text Variables 與 Embedded Files 頁可用，其他頁停用並標註 Phase 13B。內嵌檔案**不能新增**：用 `kicad-cli pcb upgrade` 實測，KiCad 載入時驗證 checksum，改壞或拿掉都會 "Unknown token 'name'" 讀不進來；checksum 是 32 位十六進位，但 MD5、MurmurHash3（x64／x86_128、種子 0／0xABBA2345、解壓縮前後資料）都對不上 KiCad 自己的值，所以不寫出可能讓 KiCad 打不開的檔案。只做列出、刪除、Embed fonts。與桌面版剪貼簿互通沒有實測（容器內沒有讀 X 剪貼簿的工具）。 |
| D12A-56 | **Ins、工具中復原、點編輯器、系統剪貼簿**：`Ins`（`eeschema.InteractiveEdit.repeatDrawItem`）複製最後放置的物件（以放置前後頂層物件的差異追蹤），位移與標籤遞增存在 Editing Options 的 Repeated Items（錄製值：水平 0、垂直 100 mils、遞增 1；該頁其他項目未做）；標籤遞增只處理尾端數字。工具進行中的復原先退掉最後一點。點編輯器的拖曳中直接改節點，放開時還原再以一個復原步驟套用。**系統剪貼簿**：使用者回報網頁內外不互通，原因是 `navigator.clipboard` 只在安全環境可用且讀取要授權，失敗時只退回內部變數。改為鍵盤 Ctrl+C／X／V 不攔截（`ActionManager.nativeClipboard`），由瀏覽器的 copy／cut／paste 事件讀寫 `clipboardData`；選單的複製在 `navigator.clipboard` 失敗時退回 `execCommand('copy')`，選單貼上讀不到時提示改用 Ctrl+V。 |
| D12A-57 | **框選與 KiCad 互通的修正**：(1) 框選左→右（window）與右→左（crossing）原本結果相同，`boxSelect` 只做「完整包含」；現在 crossing 用線段／矩形相交（文字用估計的外框）、符號編輯器用外框重疊。(2) 使用者回報 KiCad→WebOS 可以、反過來不行。用容器內的真 KiCad 重現（`scripts/kicad10-ui/xclip.py` 是 ctypes 寫的 X11 剪貼簿工具，`rec-clip.sh`／`rec-clip2.sh` 讀出 KiCad 複製的文字、把我們複製的文字貼進 KiCad 後存檔比對）：原因是「全選」把每個符號的欄位（`property`）也各自選進去，複製時寫出頂層的 `(property …)`，KiCad 貼上遇到就中止，只貼進一部分。修正：全選與框選只選頂層物件（欄位算在所屬符號上），`copyText` 也只寫出文件的頂層物件。修正後 44 條導線、27 個符號、7 個接點、2 個不連接、1 個標籤全部貼進真的 KiCad。圖紙：KiCad 在目標專案沒有該子圖檔案時貼不進去，KiCad 自己複製的圖紙也一樣（實測），所以不是我們的問題。 |
| D12A-58 | **專案管理器選單第一批**（`apps/kicad-project/libmgr.ts`）：Manage Symbol／Footprint／Design Block Libraries 共用 `openLibTables`（全域表寫 `user:/.config/kicad/10.0/{sym,fp,design-block}-lib-table`，專案表寫專案資料夾；`LibTable` 新增 `dblock` 種類，標籤 `design_block_lib_table` 由 KiCad 10.0.8 的 libkicommon 字串確認）；Configure Paths 寫入 `kicad_common.json` 的 `environment.vars`（KiCad 同格式，目前只有庫表對話框的路徑替換列表讀取它）；Help › Help／Getting Started／Get Involved／Donate／Report Bug 開新分頁到官方網址；Tools › Edit Local File 以檔案對話框選檔後交給對應編輯器。**未做**：Set Language（沒有翻譯資源，選了也不會改變介面，故不假裝接上）、Gerber Viewer／Image Converter／Calculator／Drawing Sheet Editor（App 尚未存在，Phase 18／18A）、Plugin and Content Manager、Jobset、Clone／Local History／Import Non-KiCad（需 Git 與匯入器，Phase 21 與後續）。 |
| D12A-59 | **Grids 偏好頁**（`kicad-ui/grid-prefs.ts`）：版面與預設值照 KiCad 10.0.8 錄製（`kicad10/dialogs/preferences/sch-grids.txt`）；格點以 mm 存，標籤用 KiCad 的 `50 mils (1.27 mm)` 寫法；新增／編輯接受 `50 mils`、`1.27 mm`、`0.05 in`（無單位視為 mils）。`CoordState.setPresets` 換格點清單並保持目前格點；快速格點與覆寫值以「值」為準，清單增刪排序後仍指向同一個格點。覆寫格點只在格點覆寫（`Ctrl+Shift+G`）開啟時作用：wire／bus→Wires，label／global／hier／directive／text→Text，線／矩形／圓／弧／貝茲／文字框／表格／圖片→Graphics，其餘放置工具與拖曳選取→Connected items。右鍵 Grid 子選單改用使用者的格點清單。符號編輯器的 Grids 頁尚未做。 |
| D12A-60 | **宣告式偏好頁與工具列自訂**：Display Options／Editing Options 頁（原理圖與符號編輯器共 4 頁）由 `kicad-ui/form-page.ts` 讀 `prefs-specs.ts` 的欄位描述產生（版面、標題、預設值照 KiCad 10.0.8 錄製 `kicad10/dialogs/preferences/*.txt`），值存使用者設定（`kicad.{sch,sym}.{display,editing}`、`kicad.{sch,sym}.grids`、`kicad.{sch,sym}.toolbars`）。沒有對應功能的選項（十字交叉探測、模擬、字型、網路高亮、接腳互換、欄位自動擺放、本地電源符號、封裝預覽、Rescue）**照列出但停用並以提示說明原因**，不隱藏也不假裝有效；做出對應功能時只要拿掉 `disabled`。實際生效的：格點樣式（點／線／小十字）、粗細、最小間距（`kicad-ui/grid-draw.ts`）、吸附模式、游標與「總是顯示」、顯示旗標、選取粗細與填色、線段模式（Free／90／45）、拖曳＝Drag(G) 或移動、自動標註、拖出接腳時自動開始導線、弧編輯三種模式（`Ctrl+Space` 循環）、折線中點插入頂點、圖紙預設邊框與背景色、符號編輯器預設線寬／文字／腳長／腳名與腳號大小、腳位重複間距（沿垂直於腳位的方向，往下／往右）與標籤遞增。Toolbars 頁（`toolbar-prefs.ts`）：Customize toolbars 勾選後可對每條工具列新增／移除／上下移動作與分隔線，Reset 還原；工具列以 `effectiveToolbar` 套用。偏好頁容器改為可捲動。 | 使用者要求先把不需要別人的項目做完；欄位與預設值以錄製為準，避免憑記憶寫錯。符號編輯器的腳位重複方向（往下）沒有在 KiCad 中逐一核對，依 KiCad 預設的「垂直間距 100 mils」習慣實作，若與實測不同再修。 |
| D12A-61 | **Colors 頁與色彩主題**：內建 KiCad Default／KiCad Classic 的色彩**取自 KiCad 10.0.8 自己的匯出**（`scripts/kicad10-ui/dialogs/rec-theme.sh` 在 Colors 頁以 New Theme… 讓 KiCad 寫出 JSON，存 `kicad-ui/kicad10/colors/{default,classic}.json`，原理圖區段 48 個鍵），不憑記憶。Colors 頁 46 項的標籤與順序照錄製（`sch-colors.txt`），標籤對鍵的對應（例如 Selection highlight＝`shadow`、Sheet references＝`sheet`）由鍵名與預設值逐項對過、剩下的一項靠刪去法確定。原理圖頁：Theme 下拉選單（內建主題標 `(read-only)`、New Theme… 複製目前主題）、Override individual item colors（開啟時 `sch-tools` 的 `rgba()` 忽略檔案中各物件自己的顏色）、色票（唯讀主題停用）、以主題色盤即時重畫的預覽圖、Reset Colors to Defaults；符號編輯器頁：沿用原理圖主題或指定主題。主題與選擇存使用者設定 `kicad.colors`（`user` 為使用者主題），不是 KiCad 的 `colors/*.json` 檔案；Open Theme Folder 因此停用並說明。畫布：`sch-tools` 的 `COLORS` 改為可變色盤（`applyPalette`），Reference／Value／其他欄位分色（KiCad 的 Symbol references／values／fields）；原理圖與符號編輯器的背景、格點、游標、導線預覽、ERC 標記都吃主題。**選取改成 KiCad 的畫法**：Selection highlight 色的外暈（寬度＝線寬＋2×Selection thickness）畫在物件底下，物件維持自己的顏色（原本是把物件改畫成橘色）；cross-probe 高亮用 Highlighted items 色。 | 使用者要求把配色主題做完。選取外暈的粗細（線寬＋2×厚度）依 KiCad 的外觀估計，沒有逐像素比對。DNP 標記、Drag net collisions、Rule areas 的畫法見 D12A-74～76；Hovered 因沒有可重現的情境沒畫（D12A-77）。 |
| D12A-62 | **深色主題**：`@webos/settings` 的 `Theme`（`ui.theme`＝auto／light／dark）把解析後的主題寫在 `<html data-theme>`。殼層（`Desktop`）建立 `Theme` 並在開始選單加「主題：自動／淺色／深色」循環；`apps/shared/user-settings.ts` 的 `openUserSettings` 也建立 `Theme`，所以用它的 App（專案管理器、原理圖、符號編輯器、封裝與 PCB 編輯器）自動跟隨，設定存在同一份 localStorage，切換時即時同步到 iframe 內的 App。樣式：`kicad-ui/style.css` 與各 KiCad App 樣式中寫死的淺色灰階（約 160 處）由腳本改成 `var(--k-<色碼>, <原色>)`（背景、邊框）與 `var(--kt-<色碼>, <原色>)`（文字色），淺色時外觀不變；`base.css` 的 `:root[data-theme='dark']` 定義深色對應值（Adwaita dark 風格）。透明度棋盤格保持淺色。 | 使用者要求深色主題；用「帶預設值的變數」避免逐條改寫、也不影響淺色。畫布色彩由 Colors 主題決定（D12A-61），不隨 UI 主題變，與 KiCad 相同。檔案、編輯器、檢視器、監視器、終端機、PDF、Git、服務、關於這些 App 沒有調整，深色下仍是淺色。 |
| D12A-63 | **符號編輯器的剪下／複製／貼上**（`sym-editor/clipboard.ts`、`SymbolEditor.copyText／pasteText`）：格式照 KiCad 10.0.8 的錄製（`scripts/kicad10-ui/dialogs/rec-symclip.sh`，腳位、矩形、圓、弧、多邊形、文字各一份，存成 `sym-editor/clip-*.fixture.txt`）——剪貼簿是一個只含選取項目的 `(symbol "名稱" …)`，項目放在 `名稱_單元_樣式` 子符號，外加五個隱藏欄位與 `(duplicate_pin_numbers_are_jumpers no)`。貼上接受 `(symbol …)` 或 `(kicad_symbol_lib …)`，只取腳位與圖形（欄位略過），外框中心放在游標、位移取整到目前格點，整個貼上是一個復原步驟，貼上的項目保持選取。鍵盤 Ctrl+C／X／V 走瀏覽器的 copy／cut／paste 事件（同原理圖，D12A-56），選單用 `navigator.clipboard`，不能讀寫系統剪貼簿時退回上次複製的內容。 | 兩個方向都用容器內真的 KiCad 驗證：KiCad 複製的文字讀得進來、再複製出來與 KiCad 的內容相同（排版不計，測試以標準化的一行形式比對）；本專案複製的 20 個項目貼進真的 KiCad，存檔後腳位、矩形、圓、弧、多邊形數量一致（`rec-symclip2.sh`；文字、文字方塊、Bezier 的反方向沒有實測）。與 KiCad 不同：KiCad 貼上後項目黏在游標上等點一下才放下，這裡直接放在游標位置並保持選取（之後可拖曳、旋轉、翻轉，Ctrl+Z 退掉整個貼上）。欄位（Reference、Value…）不在複製範圍，與 KiCad 的符號編輯器相同。 |
| D12A-64 | **符號編輯器的點編輯器**：選取單一圖形（折線、矩形、圓、弧、Bezier）時顯示把手（`sch-tools/point-edit.ts` 的 `pointHandles`／`movePoint` 與原理圖共用），角與頂點是 8 px 黑色方塊、邊的中點與半徑是黑色圓點（取自 KiCad 10.0.8 截圖），拖曳時直接改節點預覽、放開時還原再以一個復原步驟套用（`SymbolEditor.editPoint`），Esc 取消。**Keep pins attached when dragging edges**（Editing Options，預設開）照 `scripts/kicad10-ui/dialogs/rec-sympoint.sh` 對 KiCad 10.0.8 的實測實作（`sym-editor/point-edit.ts`）：拖矩形**邊**的把手時，腳位內側端點（連接端往本體 `length`）落在該邊上的腳位沿垂直於邊的方向移動同樣的距離（右邊 +2.54 → 腳 4 的 at.x 10.16 → 12.7；上、左、下邊同理）；拖**角**的把手腳位不動。矩形寫回時 start 左上、end 右下（KiCad 的寫法，與原本的順序可能不同）。 | 瀏覽器實測六種拖法（四邊、兩個角）存檔後的矩形與腳位座標與 KiCad 實測逐項相同；關掉選項腳位不動；拖到一半按 Esc 還原。腳位候選是目前單元畫面上的全部腳位（矩形常在共用的 unit 0、腳位在 unit 1…）；弧的編輯模式固定「Keep center」（符號編輯器的 Editing Options 沒有這個選項、也沒有 `Ctrl+Space` 循環）。 |
| D12A-65 | **符號編輯器畫到一半的復原照 KiCad 10.0.8 的實測**（`scripts/kicad10-ui/dialogs/rec-symundo.sh`、`rec-symundo2.sh`）：折線畫三點後按 Ctrl+Z 或 BackSpace，畫面不變、點不會被一個個退掉（與原理圖的導線不同）；但先提交一個矩形、再開折線畫兩點時按 Ctrl+Z，畫到一半的折線整個放棄（工具仍在）且矩形被復原。所以 `undo`／`redo` 在畫圖形中：沒有可復原／重做的內容就什麼都不做（不放棄畫到一半的圖形）；有的話先 `drafter.cancel()` 再復原／重做。原本的行為是復原文件但畫到一半的點還留著。 | 瀏覽器實測兩種情況（無可復原時折線可繼續完成並存檔；有可復原時折線放棄且矩形復原）。原理圖的「退掉最後一點」維持（導線工具是 KiCad 自己的行為，D12A-56）。 |
| D12A-66 | **Page Settings 的 Drawing Sheet 瀏覽按鈕**：File 欄右邊的 24×24 圖示按鈕（`rec-wks.sh` 實測：按下去開 `Drawing Sheet File` 檔案對話框，篩選 `Drawing sheet files (*.kicad_wks)`，控制項樹存成 `kicad10/dialogs/page/wks-file-chooser.txt`）。用 D12A-45 的 VFS 檔案對話框，起始資料夾是目前圖框檔所在處（沒有就專案資料夾）；選到專案資料夾裡的檔案存成相對路徑、其他存完整 VFS 路徑，然後與手打路徑走同一條路（寫入 `.kicad_pro`、載入、找不到時提示改用內建圖框）。 | 瀏覽器實測：按鈕開對話框、選檔後 File 欄填入 `iso.kicad_wks`、OK＋存檔後 `.kicad_pro` 的 `schematic.page_layout_descr_file` 是 `iso.kicad_wks`。KiCad 選檔後寫入欄位的路徑形式（相對／完整）沒有另外實測，沿用 KiCad 的一般做法。 |
| D12A-67 | **VFS 檔案對話框補完（Recent／Trash／搜尋）與 Save As 的三個子圖選項**：(1) GTK 對話框（`rec-filegtk.sh` 實測，Recent 與搜尋的控制項樹／欄位存在 `kicad10/dialogs/file/`）：Places 最上面是 Recent，Ctrl+F 開搜尋列，搜尋結果欄位多一欄 Location；WebOS 版 `file-dialog.ts` 加入 Recent（localStorage `webos.kicad.recent`，選檔完成時記錄，已被刪除的檔案開啟時略過）、Trash（唯讀地列出 `.trash/`，把檔名尾端的 `.<時間>-<亂數>` 去掉並顯示原始名稱，不能在裡面開啟或存檔）、Ctrl+F 搜尋（以目前資料夾為根遞迴比對檔名，Esc 先關搜尋再關對話框，搜尋中篩選器停用）。存檔模式不提供 Recent／Trash／搜尋（與 GTK 存檔模式相同）。(2) Save As 的子圖選項（`rec-saveas.sh` 用真的 KiCad 10.0.8 對一個「一張在專案外、一張在專案內」的階層各跑三種選項，結果存成 `saveas-{all,internal,none}.txt`）：**Copy all subsheets**＝兩張都複製到新資料夾，專案外的攤平成檔名、Sheetfile 改成該檔名；**Copy internal subsheets only**（預設）＝只複製專案資料夾內的，專案外的不複製、Sheetfile 仍指向原檔；**Do not copy subsheets**＝都不複製，專案內的 Sheetfile 改成從新資料夾回到原檔的相對路徑（`../proj/local_sub.kicad_sch`），專案外的不變。三種在 `save-as.ts` 以純函式 `planSaveAs`／`serializeWithSheetFiles` 實作，只改寫另存出去的文字，不動記憶體裡的文件。(3) 為了讓專案外的子圖真的能載入，`loadProject` 現在用 `resolveRel` 以根圖資料夾解析 Sheetfile 的 `.`／`..`（不能超出磁碟區，原生絕對路徑視為找不到）——伺服器本來就拒絕含 `..` 的路徑，之前這種子圖會默默不出現在階層裡。 | 單元測試（`file-dialog.test.ts` 10 項、`save-as.test.ts` 9 項，含 KiCad 的三組錄製結果）；瀏覽器實測：三種選項另存後的檔案清單與 Sheetfile 與 KiCad 的錄製逐項相同，另存後新檔案開得起來、階層列出兩張子圖（專案外的 `../ext/…` 與回指的 `../proj/…` 都載入）。**與 KiCad 不同／沒有錄到的地方**：KiCad 另存新專案時也會寫 `.kicad_prl`，這裡只寫 `.kicad_pro`；Copy all 時專案外子圖檔名與其他子圖相同的處理方式 KiCad 沒錄到，這裡加 `_1`、`_2` 後綴避免覆蓋；子圖的 Sheetfile 一律視為相對於根圖資料夾（KiCad 對巢狀子圖是相對於其父圖，原本的簡化沒變）；GTK 的 Trash 在容器裡無法錄製（沒有垃圾桶服務），Trash 檢視沒有對照參考；Recent 的 Location 欄顯示完整的 VFS 上層路徑（GTK 錄到的是空白）；Other Locations 沒做。 |
| D12A-68 | **圖片（Bitmap）的屬性面板與 Image Properties 對話框**（錄製 `rec-imageprops.sh`～`rec-imageprops4.sh`，對真的 KiCad 10.0.8 實測）：(1) 面板標題 Bitmap；Basic Properties 是 Position X／Y，Image Properties 是 Scale、Transform Offset X／Y、Width、Height（Width／Height 可改，換算成縮放、寬高比不變、中心不動；Scale 欄位不做大小檢查，只擋零、負數與非數字）。面板的 mils 顯示到 3 位小數（66.665、133.335、50.083；原本是 2 位）。(2) 大小：像素 ÷ PPI × 25.4 × scale，取整到內部單位 0.1 µm（30×20 px、300 PPI 是 100 × 66.665 mils；縮放 0.5 是 50 × 33.335）。PPI 讀 PNG 的 `pHYs`（每公尺像素 × 0.0254 取整數：`-density 600` 顯示 599），沒有就是 300；之前一律當 300。訊息面板新增 Bitmap／PPI／Scale（6 位小數）／Width／Height，mils 取整數（66.665 顯示 67）。(3) Transform Offset 是只存在記憶體的偏移：顯示的位置（＝檔案的 `at`）＝基準位置＋偏移，縮放時偏移跟著乘縮放比例（實測：偏移 100 mils 再縮放到 0.5，位置 -2800 → -2750、偏移 50 mils），檔案不存偏移；WebOS 以 WeakMap 記錄，位置與記錄不符（復原、移動）就歸零。(4) Image Properties 對話框（`E`／雙擊）：Position X／Y（376 px 寬、右邊單位）、300×300 預覽、Scale、PPI（唯讀）、Convert to Greyscale、OK／Cancel。灰階用 wxImage 的權重 0.299／0.587／0.114 四捨五入（紅 255,0,0 → 76,76,76），輸出的 PNG 不帶解析度（KiCad 也是，重新載入後 PPI 回到 300）。Scale 檢查（OK 時）：負數 →「Scale must be a positive number.」；0、非數字、或縮放後最小邊（像素數無條件捨去）小於 50 mils（1.27 mm）→ Error「This scale results in an image which is too small (X mm or Y mil).」（實測 0.7 錯誤、0.75／0.8 通過；訊息列的是最小邊捨去後的值，例如 0.04 顯示 0.00 mm）；寬度超過 20 in（508 mm）→ Question（Yes／No）「This scale results in an image which is very large (X mm or Y in). Are you sure?」（實測 200 通過、210 要確認）；不合格時對話框不關閉。 | 單元測試（`graphics.test.ts`、`image-props.test.ts` 共 50 多項，含 11 個「太小」、5 個「太大」、11 個通過的 Scale 值逐一對照 KiCad 的訊息）；瀏覽器實測：面板列與值、訊息面板、對話框的版面與 KiCad 截圖一致，灰階預覽是 #4c4c4c，錯誤／確認／取消／OK 後存檔（`(at -50.8 -22.86) (scale 2)`）。**與 KiCad 不同／沒驗證的地方**：灰階後的 PNG 是 8 位元 RGBA（KiCad 輸出調色盤 PNG），位元組不同、畫面相同；JPEG 的解析度（JFIF density）沒有讀，一律 300 PPI；大小檢查的上限對高大於寬的圖是以較大的邊判斷、訊息列較大的邊（KiCad 只錄到寬大於高的圖）；Transform Offset 在畫面上沒有任何效果（KiCad 實測也只是改位置）；面板 Scale 欄位輸入不合格的值時沒有訊息（KiCad 沒錄到）；Place Images 放置時沒有跟著游標的預覽。 |
| D12A-69 | **表格儲存格的選取與編輯**（錄製 `rec-table1.sh`～`rec-table9.sh` + `tablegen.py`，對真的 KiCad 10.0.8 實測；記錄在 `kicad10/dialogs/table/`，行為整理在 `behavior.md`，選單在 `schematic-context-table{,-cell,-cells,-merged-cell}.md`）：(1) 點表格選到游標下的**儲存格**（淡藍底 rgb(170,230,255)，只選一格時右緣、下緣中點各一個黑色把手，拖曳只改被拖的那一欄／列）；框選完全包住整張表格時選表格本身，只碰到一部分時選碰到的儲存格；Shift＋點同一張表格的另一格擴張成外接矩形。選取過濾器照常。(2) 右鍵選單有四種（單格、已合併的單格、多格、整張表格），資料驅動自錄製的選單；Select Column(s)／Row(s)／Table、Add Row Above／Below、Add Column Before／After、Delete Row(s)／Column(s)、Merge／Unmerge Cells、Edit Table…（`Ctrl+E`）、Export Table to CSV…（存檔對話框，欄位含逗號、引號、換行時加引號，文字變數展開）。每個操作一個復原步驟；合併後只剩合併出來的格被選取。(3) Delete／Cut 只清掉選取儲存格的文字（格子留著）；Copy／Paste 儲存格沒有反應（KiCad 也是）；Move／Drag／Rotate／Mirror／Duplicate／Align to Grid 對整張表格作用。(4) 屬性面板：儲存格是 Table（欄寬、列高）／Cell Properties／Margins／Text Properties，表格是 Basic Properties（Start X／Y）／Table Properties（外框、標題列、分隔線）；訊息面板儲存格是 Table Cell（欄字母＋從 0 起算的列，如 `B0`）／Text／Cell Width／Cell Height／字型，表格是 Table｜N Columns。(5) Table Cell Properties 對話框（`E`／雙擊單格）：Cell contents、水平／垂直對齊、字型、大小、粗斜體、文字顏色、背景填色、四個內距、Edit Table…、Syntax help；Edit Table… 關掉本對話框開 Table Properties。(6) 順手修正：點編輯器與表格把手拖曳時預覽沒有即時重畫（只在放開後更新）。 | 單元測試（`sch-tools/table.test.ts` 17 項，逐格比對 `kicad10/dialogs/table/` 的 KiCad 輸出，含 CSV；`apps/schematic/table-ui.test.ts` 15 項：選取、框選、Shift＋點、選單種類、動作、面板、訊息面板；`model.test.ts` Delete 清文字）；瀏覽器實測（Chromium）：點選、Shift 範圍、框選、單格／多格／合併格右鍵選單的項目、Add Row／Column、Merge／Unmerge、Delete 清文字、`E` 對話框改文字與 Edit Table…、拖曳把手改欄寬（含即時預覽與復原）、Export CSV 寫出檔案。**與 KiCad 不同／沒驗證的地方**：表格的旋轉、鏡射不支援（KiCad 會轉，但錄到的結果有負的寬高，不能當作正確行為）；KiCad 10.0.8 在合併區域旁增刪列／欄時存出前後不一致的 `span`（`kicad-merged-edge/`），WebOS 保持合併區域一致（刪掉合併格的列時，文字移到新的左上格；在合併範圍裡插入時範圍延伸），不照抄；多格選單的 Align 子選單尚未實作（選了顯示尚未支援）；Merge 對空白格的行為是假設（只合併非空文字）；Shift＋點的範圍語意只錄了一次、框選整張表格的判斷由兩次錄製推斷；Table Cell Properties 版面依錄製座標近似排出，沒有逐像素比對。 |
| D12A-70 | **偏好設定的 Common 頁與 Maintenance 頁**（錄製 `rec-prefs3.sh`～`rec-prefs8.sh`，對真的 KiCad 10.0.8 實測；`kicad10/dialogs/preferences/{common,maintenance}.txt`、`common-choices.txt`、`common-effects.md`）：(1) Common 頁改成與 KiCad 相同的兩欄版面（Rendering Engine／Helper Applications／User Interface｜Scaling／Editing／Session／Project Backup），欄位名稱、預設值與下拉選項逐項對照錄製的控制項樹（單元測試讀 `common.txt`）。設定存在 `kicad.save`，與原本的自動儲存／備份設定共用同一個鍵（`saveSettingsStore` 只改自己的欄位）。(2) **有實際效果**的選項：Toolbar icon size（實測 Small／Normal／Large 的圖示是 16／24／32 px、按鈕 24／32／40 px；WebOS 圖示本來就小一點，依比例用 16／22／30 px 與 24／30／38 px 的按鈕）、Icon theme（Light＝深色線條、Dark＝淺色線條、Automatic 跟殼層主題）、Use alternating row colors in tables（欄位表格與快捷鍵清單的偶數列）、File history size（預設 9，專案管理器 File → Open Recent 的筆數，原本固定 10）、Automatically backup projects 與 Maximum total backup size。選項在 `<html>` 的 `data-kui-*` 屬性上生效，所有 KiCad 相關 App 啟動時（`implementHotkeyDialogs`）套用、改設定後即時更新，並在 Chromium 實測（改大小與主題後按鈕與圖示尺寸、顏色、重新載入後維持、Reset Common to Defaults）。(3) Common 頁多出 WebOS 自己的 Auto Save 區段（自動儲存間隔、備份最短間隔、備份保留份數；KiCad 10 的 Common 頁沒有這些），偏好設定對話框加寬到 1120 px 才放得下兩欄。(4) Maintenance 頁：3D cache file duration（停用：沒有 3D 快取）、Clear "Open Recent" History（清掉專案管理器的最近清單）與兩個重設按鈕；按下後頁面頂端出現訊息列（「File history cleared.」「All dialogs reset to defaults.」「"Don't show again" dialogs reset.」，皆為錄製的原文）。WebOS 沒有儲存對話框大小與「不再顯示」旗標，所以這兩個按鈕只回報（狀態本來就是預設）。 | 單元測試（`common-spec.test.ts` 13 項：欄位、預設值、下拉選項對照錄製；正規化與範圍；與自動儲存設定共用不互相覆蓋；`<html>` 屬性；Maintenance 按鈕與訊息；`kicad-project/model.test.ts` 的 File history size）；瀏覽器實測（Common 頁版面、改工具列圖示大小與圖示主題、Maintenance 按鈕與訊息列）。**停用並標明原因的 Common 選項**：Rendering Engine 與 Antialiasing（WebOS 用瀏覽器畫布）、Text editor 與 PDF viewer（沒有外部程式）、Show scrollbars in editors（尚未畫捲軸；錄製時 GTK 的捲軸隱藏，看不到畫面）、Focus follows mouse（沒有 PCB 編輯器）、Show popup indicator…（錄製時按 Ctrl+U／Alt+1／Alt+2／Alt+4／Shift+S 都沒有出現彈窗，無從模仿）、Disable custom cursors（WebOS 編輯器只用標準游標）、High-contrast dimming（需要 PCB 圖層）、Display PPI（瀏覽器提供縮放；Scaling 的尺規與單位選單也沒做）、Warp mouse（網頁不能移動游標）、First hotkey selects tool（WebOS 的快捷鍵一律只選工具、不會在游標處直接開始畫；KiCad 預設是直接開始）、Remember open files（WebOS 自己還原視窗）、Backup Format／Location（只寫 zip、只寫在專案資料夾）。**沒有做／沒驗證**：Reset All Program Settings to Defaults（錄製時按下去沒有任何回應，行為未知，按鈕停用）；表格交替列顏色用 rgba 近似（容器裡的庫表只有一列，看不出 KiCad 的實際顏色）；File history size 的範圍（0–99）是假設；偏好設定樹的其他頁仍標示尚未支援：SpaceMouse（硬體）、Version Control（Phase 21）、Schematic Editor › Field Name Templates（已錄製控制項，尚未實作）、Data Sources、Simulator（Phase 13C）、Footprint Editor／PCB Editor／3D Viewer／Gerber Viewer／Drawing Sheet Editor 的各頁（Phase 14、15、18、18A）、Packages and Updates、Plugins。 |
| D12A-71 | **可浮動的面板**（`packages/kicad-ui/dock.ts`、`dock.test.ts`、`style.css`）：(1) 面板標題列可拖曳：移動超過 6 px 就從停靠區拔出，變成浮動面板（固定定位的方塊，掛在 `document.body` 的 `.kui-dock-floats` 圖層，z-index 60，不擋住圖層以外的滑鼠事件）；浮動時可拖標題列移動、拖右下角調整大小（最小 180×110，`ResizeObserver` 記下寬高），位置會夾在視窗內。(2) 放回停靠：雙擊標題列、按標題列的「⇄」按鈕（浮動時等於放回原來那一側），或把浮動面板拖到視窗左／右邊緣 48 px 內放開（邊緣判斷 `dropSide`），就停靠到那一側。(3) 版面記在 localStorage（`webos.<editor>.dock` 多一個 `float:{x,y,w,h}`），重新載入後仍是浮動；視窗縮小時重新夾住位置。拖曳用 window 層級的 `pointermove`／`pointerup`／`pointercancel`，因為節點搬到浮動圖層時 pointer capture 會遺失。 | 單元測試（`dock.test.ts` 3 項：`clampFloat`、`dropSide`、`parseDockLayout` 讀取 `float`）；瀏覽器實測（Playwright：把 Properties 拖出、移動、調整大小、重載仍浮動、雙擊放回停靠、拖到右緣停靠到右側，無主控台錯誤）。**近似／沒做**：KiCad 的 wxAUI 浮動視窗是獨立作業系統視窗，WebOS 用頁內浮動方塊代替（不能拖到瀏覽器視窗外）；沒有錄製 KiCad 的浮動外觀與停靠提示（藍色預覽區），邊緣停靠只用 48 px 規則近似，且只能停靠到左右兩側；浮動面板不能互相疊放成分頁；只套用在使用 `Dock` 的編輯器；網路導覽（Net Navigator）與設計區塊面板仍未做。 |
| D12A-72 | **Net Navigator 面板**（View → Panels → Net Navigator；錄製 `rec-netnav.sh`、`rec-netnav2.sh`～`rec-netnav12.sh` 對真的 KiCad 10.0.8 實測，詳細結果在 `kicad10/panels/net-navigator.md`，示範檔由 `netgen.py` 產生）：(1) 資料（`sch-tools/net-nav.ts`，純函式）：`Nets` → 網路（名稱同 Connection Name／網表：區域標籤 `/名稱`、子圖紙 `/Sub/名稱`、全域標籤與電源是名稱本身、沒有名稱的由腳位自動命名如 `unconnected-(R3-Pad1)`，沿用 eda-core 已與 kicad-cli 比對過的命名）→ 圖紙（`Root`、`Root/Sub`）→ 物件（`Label '…' at (3150 mils, 3500 mils)`、`Global label`、`Hierarchical label`、`Netclass label`、`Sheet 'Sub2' pin 'HP'`、`Symbol 'R1' pin '1'`），物件依顯示文字排序、座標用目前單位；導線、接點等不列出，沒有標籤也沒有腳位的網路不列出。(2) 過濾只比對網路名稱、不分大小寫：Wildcard 模式含 `*`／`?` 時要符合整個名稱（含 `/` 前綴）、不含時是子字串；Regex 模式是正規表示式搜尋；比對行為逐項照錄製（單元測試 `net-nav.test.ts` 把錄製的比對矩陣寫成斷言）。(3) 面板（`apps/schematic/net-nav.ts`）：預設隱藏、停在 Properties 與 Hierarchy 之間；搜尋框＋清除鈕＋齒輪（Wildcard Search／Regex Search，記在 localStorage）；樹可用滑鼠與方向鍵操作，網路預設展開、圖紙預設收合；右鍵選單 `Expand All`／`Collapse All`（Nets 維持展開）／`Find in Net Inspector`（停用）；點物件列換到該圖紙（整頁置中）並在物件離開畫面時平移到中央。(4) 右鍵畫布上導線、匯流排、標籤等 → **Find in Net Navigator**（`eeschema.InteractiveEdit.findNetInInspector`）：打開面板、把搜尋框設成該網路的完整名稱，只剩該網路（與錄製相同）；Regex 模式下名稱的特殊字元會先跳脫，否則 `unconnected-(R3-Pad1)` 比不到。編輯後（面板顯示時）與換單位時重新整理。 | 單元測試（`net-nav.test.ts` 8 項：網路名稱與次序、物件文字、跨圖紙的 `Root/Sub` 與圖紙腳位／階層標籤、無標籤導線不列出、Wildcard 與 Regex 比對矩陣、空過濾）；瀏覽器實測（Playwright：從 View 選單打開、Expand／Collapse All、點子圖紙的腳位會換頁並選取、Wildcard／Regex 過濾與切換、清除鈕、右鍵導線 Find in Net Navigator 兩個網路、符號選單沒有該項）。**與 KiCad 不同／沒做**：KiCad 的網路順序沒有規律（既不是字母順序也不穩定，無法重現），WebOS 依名稱字母排序；點物件列 KiCad 只移動十字游標、不選取，WebOS 的游標就是滑鼠所以改為選取物件；物件列的提示（完整文字）用瀏覽器原生 `title`；不支援 Find in Net Inspector（沒有 PCB）；寫錯的正規表示式當作沒有符合（KiCad 的行為未驗證）；格子座標不取整（KiCad 的小數位數未驗證）；匯流排成員、群組匯流排的網路列法只驗證了含標籤的匯流排；選取後的「網路高亮」（`` ` ``）、下一個網路項目（`Tab`）仍未做。 |
| D12A-73 | **Field Name Templates 頁與 Symbol Properties 的範本欄位**（Preferences › Schematic Editor › Field Name Templates；錄製 `rec-fieldtpl.sh`～`rec-fieldtpl4.sh`、`rec-newfield.sh` 對真的 KiCad 10.0.8 實測，結果在 `kicad10/dialogs/preferences/field-name-templates.md`）：(1) 頁面（`kicad-ui/field-templates.ts`）：標題 `Global Field Name Templates`、`Name`／`Visible`／`URL` 三欄表格、下方 `+` ↑ ↓ 垃圾桶；`+` 新增 `Untitled Field` 並直接進入名稱編輯（雙擊也可改名，Enter 確定、Esc 取消編輯）；勾選方塊一按切換；按 Preferences 的 OK 才存（設定鍵 `kicad.sch.fieldTemplates`），`Reset Field Name Templates to Defaults` 清空。(2) 範本**不會**在放置符號時加進符號（錄製：放 `Device:R` 存檔只有五個標準欄位）；只在開 Symbol Properties 時，符號沒有的範本欄位（以名稱比對）以空值加進欄位表最下面（Show＝Visible、Show Name 關、Center／Center），按 OK 才寫進符號（沒勾 Visible 的 `(hide yes)`、位置在符號原點），與錄製的存檔一致；取消不留痕跡。(3) 順帶修正兩個與 KiCad 不符之處（錄製 `rec-newfield.sh`）：新增欄位的預設名稱是 `Field`＋目前欄位數（5 個欄位時是 `Field5`，原本是找最小沒用過的 `Field1`）；符號屬性表新增列的對齊是 Center／Center（原本 Left／Center）。 | 單元測試（`field-templates.test.ts` 4 項：壞資料整理、缺少的範本、上下移動邊界、新欄位命名）；瀏覽器實測（Playwright：沒有範本時 Symbol Properties 只有四個欄位；新增三列、輸入名稱、Esc、勾選、上移、刪除、OK 後重開仍在；Symbol Properties 出現範本欄位，OK 後存檔有 `MPN`（顯示）、`Vendor`（`hide yes`））。**與 KiCad 不同／沒做**：`URL` 勾選只存起來、沒有任何效果（錄製看不出差別）；名稱空白或重複時的行為 KiCad 未驗證，WebOS 丟掉空白名稱、重複的只留第一個；專案層級範本（Schematic Setup）與「Add as a global template」沒做；新欄位只寫 `property`，不像 KiCad 另外寫 `(show_name no)`／`(do_not_autoplace no)`（讀回行為相同）；Properties 面板不加範本欄位（未驗證 KiCad 是否會）。另外（`rec-menuicons.sh`）確認 KiCad 10.0.8 的 GTK 選單項目沒有圖示，工具列圖示在兩個編輯器已齊全，「選單圖示」不需要做。 |
| D12A-74 | **DNP 標記的畫法**（Colors › DNP markers；錄製 `rec-dnp*.sh`，規格見 `kicad10/colors/drawing.md`）：符號或圖紙設了 `dnp yes` 時，(1) 它的線、填色、腳位、欄位、圖紙框與圖紙欄位全部變暗（HSL 明度的灰與背景各取一半，無條件捨去，與 KiCad 逐像素一致：`#840000`→`(155,155,152)`、`#006464`→`(147,147,144)`）；(2) 畫兩條不可選取的 X（DNP markers 色彩，線寬 18 mil、圓頭，不帶 `src`，畫在最上層，所以 SVG／PDF 也會輸出）。符號的 X 外框＝本體外框（含線寬一半）依腳位超出本體的量放大（`mx = max(0.6·dx, 0.3·dy)`、`my = max(0.6·dy, 0.3·mx)`，腳位外框是腳位線外擴 10 mil），圖紙的 X＝圖紙框外擴（水平 28 mil、垂直 57 mil）。純函式與測試在 `sch-tools/dnp.ts`；`COLORS` 多了 `background`、`dnp`、`dragCollision`、`ruleArea`、`hovered` 五個鍵，由主題色盤套用。 | 單元測試（`dnp.test.ts` 10 項：顏色解析與變暗、以錄製的長方形符號比對 X 外框的半寬半高，含無腳位、水平腳位、垂直腳位 50／100／200／400 mil、四邊、左二右一；`dnp-render.test.ts`：變暗、X 的顏色與線寬、跟著色盤變）；瀏覽器實測（Playwright 載入 KiCad 錄製的 DNP 電阻：灰 `(155,155,152)`、文字 `(147,147,144)`、X 單線 `(224,45,47)`、交叉處 `(210,31,34)` 與 KiCad 的 `(223,45,48)`／`(210,32,34)` 相符；X 外框半寬半高與 KiCad 差 2–3 mil；DNP 圖紙）。**與 KiCad 不同／沒做**：X 外框在低解析度的量測有 2–3 mil 的差距；圖紙的外擴是經驗值；庫符號中的文字不計入本體外框；選取 DNP 物件時 KiCad 的 X 變亮、WebOS 維持原色；隱藏腳位一律計入外框。 |
| D12A-75 | **規則區域（rule_area）的顯示**（Colors › Rule areas）：`buildScene` 把 `(rule_area (polyline …))` 畫成封閉的多邊形，沒指定線色時用 Rule areas 的色彩，沿用檔案裡的線型（預設 dash）與線寬（0＝預設線寬），改主題色盤即時重畫。（工具、選取與編輯見 D12A-78。） | 單元測試（`dnp-render.test.ts` 2 項：封閉虛線多邊形與顏色、色盤改色）。 |
| D12A-76 | **Drag net collisions 的畫法**（Colors › Drag net collisions）：拖曳（G）符號時，被拖曳符號的腳位在新位置若落在另一個**具名網路**（有標籤、全域／階層標籤或電源符號）的腳位、階層腳位、標籤端點或導線上，而原本的網路也有名稱，就在該點畫一個圓（半徑 58 mil，外圈 6 mil；填色透明度＝色彩×0.08、外圈×0.8，實測 KiCad Default 的填色 `(255,228,224)`、外圈 `(255,95,96)`）；Move（M）不畫，與錄製一致。純函式 `dragCollisions`（`sch-tools/drag-collision.ts`）以連通圖判斷網路；畫布每個畫面重算（`App` 的 `drawDragCollisions`）。 | 單元測試（`drag-collision.test.ts` 6 項：R1 拖到 R2 上兩處碰撞、沒落在其他網路上、落在導線上、對方沒名稱、沒有被拖曳的符號、顏色透明度）；瀏覽器實測（Playwright：G 拖到 R2 上兩個腳位各一個圓，M 沒有）。**與 KiCad 不同／沒做**：KiCad 的 G 會把導線以直角重新繞線並預覽，繞線轉角碰到其他網路也畫圓（錄製有四個圓），WebOS 的導線只在放下時拉伸端點，預覽中導線不動，所以只有腳位位置的圓；兩個沒有名稱的網路接在一起是否算碰撞，錄製沒涵蓋，WebOS 不算；KiCad 的 Move 會畫舊導線端點到新腳位的紅色鬼線，WebOS 的 Move 不拉伸導線，沒有對應物。 |
| D12A-77 | **Hovered items 的顏色不畫**：四次錄製（`rec-hover*.sh`：游標停在符號、導線、標籤、腳位上；選取與未選取；工具作用中與否；Net Navigator 與 Properties 面板內移動）都看不到任何畫面變化，無法重現這個顏色在 KiCad 10.0.8 的使用情境，不憑猜測畫。主題裡的色彩項目照常保存（`COLORS.hovered`），之後若找到觸發情境再接上。 | 以錄製確認（像素差分：灰階以外的變化為 0）。這是已知的缺口，STATUS 列為 ❌。 |
| D12A-78 | **規則區域（rule_area）的工具、選取與編輯**（13B【v9】；錄製 `rec-rulearea.sh`，畫面與檔案格式見 `kicad10/colors/drawing.md`）：(1) **Place › Draw Rule Areas**（原理圖編輯器的這個動作在 KiCad 10.0.8 沒有預設快捷鍵；`Ctrl+Shift+K` 是 PCB 編輯器的）：點出多邊形，雙擊或**點回第一點**（至少 3 點）封閉；畫的時候是淡填色的封閉多邊形加 1 px 框線（Rule areas 色），完成後依檔案格式存成 `(rule_area (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no) (polyline (pts …) (stroke (width 0) (type dash)) (fill (type none)) (uuid …)))`，與 KiCad 10.0.8 寫出的檔案逐項相同（`rule-area.test.ts` 用 KiCad 檔案當固定樣本）。(2) 選取對象是 `rule_area` 節點本身：點線命中、框選、Selection Filter 的 **Rule Areas** 項目改為有作用（不再灰掉）；移動／旋轉／鏡射／刪除／復原沿用通用運算；選取時顯示頂點與邊中點的控制點（拖頂點改點，拖邊中點在該邊插入新頂點，含封閉邊）。(3) **Rule Area Properties**（`E` 或雙擊）與 Properties 面板：Attributes 四個旗標（Exclude from simulation／bill of materials／board、Do not populate）與 Shape Properties（Shape＝Polygon、Line Width／Style／Color、Fill），訊息面板顯示 Rule Area、Points、Line Style、Line Width、Resolved netclass。(4) 圖形物件的 Attributes 旗標（`attributeApplies`）對規則區域生效（Do not populate＝`dnp`，不含 Position files）。 | 單元測試：`rule-area.test.ts`（檔案格式、封閉判斷、少於 3 點不建立、頂點與中點把手、屬性旗標、復原）；`dnp-render.test.ts` 的規則區域顯示。Chromium（Playwright）實測，腳本在暫存目錄、未納入版本控制：選單 Place › Draw Rule Areas → 畫 4 點 → 點回第一點封閉 → 點選 → Properties 面板與 Rule Area Properties 對話框 → M 移動 → Ctrl+S → 檔案內容 → Delete，無 console 錯誤。**限制**：(a) 預覽時的 90° 轉角沿用圖形線的 `line_mode`，沒有另外錄製 KiCad 在 Free angle／45° 下的規則區域預覽；(b) 規則區域與符號的**實際作用**（ERC 的「規則區域內不放置」、DNP／排除 BOM 的傳播到區域內符號）屬於 KiCad 的後續行為，**未實作**；(c) 畫布上看不到 Fill 選項以外的 Fill 色細節（Fill 色預設 none，已涵蓋）。 |
| D12A-79 | **畫布畫出虛線／點線**：先前畫布（Canvas）完全不使用 `setLineDash`，`stroke type dash/dot/dash_dot/dash_dot_dot` 的導線、匯流排、圖形線、矩形、文字框、規則區域在畫面上都是實線，只有 SVG／PDF 輸出有虛線，且樣式是估計值（12w／4.5w）。改為用 `kicad-cli sch export svg` 的實測 `stroke-dasharray`（預設線寬 0.1524 mm 與 0.5 mm 兩種線寬，比例一致）：dash＝線段 11w、空隙 4w；dot＝0.2w、空隙 4w；dash_dot、dash_dot_dot 為其組合（圓端點各吃半個線寬，視覺上是 12w／3w）。共用函式 `dashPattern(kind, width)`（`sch-tools/render.ts`）給畫布、SVG、PDF 三處使用；線寬小於預設線寬以預設線寬計；縮到週期不足 2 px 時畫面改為實線避免鋸齒；選取外暈與 hover 命中框仍是實線。 | `dash.test.ts`：四種線型兩種線寬的比例等於 kicad-cli 實測值，SVG 輸出帶 `stroke-dasharray="1.6764 0.6096"`。Chromium 實測：規則區域完成後的虛線外觀。**限制**：畫布上的虛線沒有與 KiCad GAL 逐像素比對（GAL 不經 SVG 繪圖器，節距可能有半個線寬以內的差異）；弧線與圓（`CirclePrim`）目前沒有 dash 屬性，所以虛線的圓／弧仍畫成實線。 |
| D12A-80 | **單一圖形物件的旋轉／鏡射樞紐**（`SchEditor.rotate`／`mirror`；錄製 `rec-rotate.sh`、`rec-rotate2.sh`：每種物件一份原理圖，全選後按 R／X／Y、存檔，取回檔案比座標）：做規則區域時發現單一導線、折線、矩形等沒有 `at` 的物件旋轉會繞著**頁面原點 (0,0)** 轉到頁面外（舊程式用 `getAt` 當樞紐），KiCad 不是這樣。實測規則：(1) **R 旋轉**：單一導線／匯流排／兩點折線（KiCad 中都是 `SCH_LINE`）繞**終點**；單一矩形、三點以上的折線、規則區域、圓、弧繞**外框中心**，並對齊 **0.635 mm 半格**（`GetNearestHalfGridPosition`；中心 (100,100) → (99.695,99.695)）；(2) **X／Y 鏡射**：單一物件繞它的位置——導線＝起點、矩形＝start、多邊形與規則區域＝第一點、圓與弧＝圓心；(3) **多個物件**：旋轉與鏡射都繞選取外框中心（對齊半格；T 形兩條導線的實測交點 (100,100) → (109.525,89.865)）。舊程式多物件用 1.27 mm 格點取整，是錯的。另外：矩形變換後 start 一律是左上角、end 右下角（`Normalize()`）；鏡射後弧的 start 與 end 對調（維持轉向）。有 `at` 的物件（符號、標籤、文字…）仍繞自己的位置，沒有重新錄製。 | `rotate-pivot.test.ts` 34 項：導線（水平、垂直、方向相反、長）、匯流排、兩點折線、三點折線、規則區域、矩形、圓、弧各做 R／X／Y，座標與 KiCad 存檔一致；多物件樞紐 1 項。Chromium 實測規則區域 R（繞中心轉成直立）與 X（繞第一點左右翻）。**限制**：(a) 半格固定 0.635 mm，沒有隨目前格點大小改變（KiCad 取目前格點的一半）；(b) 外框用幾何點（不含線寬與文字），KiCad 用物件外框，含線寬的差距會在半格取整後多半消失，但不保證；(c) Bezier、文字方塊、圖片、表格、圖紙、群組的單一物件樞紐**沒有錄製**，沿用舊行為；(d) 圖片、表格、圖紙仍只平移不旋轉（既有限制）。 |
| D12A-81 | **網表格式 OrcadPCB2、CADSTAR、PADS、Allegro 對齊 kicad-cli 10.0.8**（`sch-tools/netlist-formats.ts`；`kicad-cli sch export netlist --format …` 在 12 個官方示範專案上的輸出逐字比對，檔頭日期與來源路徑除外）：舊版 `exportNetlist` 的這幾種格式是自己編的簡化版（沒有 `$noname`、腳位格式、換行規則）。實測規則：(1) **元件順序**：圖紙依**頁碼**排（`Hierarchy()`；KiCad 載入時會把重複或空白的頁碼改成最小的未使用正整數，CM5_MINIMA_3 的 USB 與 PCIe-M2 都寫 7，後者變成 2），同一圖紙內依符號在檔案中的順序，多單元符號只列第一個；(2) **名稱與空白**：OrcadPCB2 值與封裝的空白換成底線、沒封裝寫 `$noname`、值空寫 `~`、腳號靠右對齊 4 格（`( %4s`）、沒網路的腳位寫 `?`；CADSTAR 封裝**不**換底線、值換；PADS 封裝換底線、沒封裝用值；(3) **網路**：用含 `on_board no` 符號腳位的完整連線（PADS、CADSTAR、Allegro 的 `$NETS` 都列出它們，元件清單不列）；名稱依位元組排序，網路內節點依元件、腳號（字串）排序；腳數不足（CADSTAR、PADS 要 2、Allegro 要 1）或沒名稱的不列；PADS 每行第一行 7 個節點、之後 6 個換行；(4) **Allegro**：沒有任何腳位的元件（安裝孔、標誌）不列；封裝名稱是 `<值>_<封裝>` 小寫、位元組不是字母數字的換成底線（`µ` 兩個位元組變兩個底線），第三欄是 `Tolerance` 欄位，ROOM 是圖紙名稱（根圖是檔名）的非字母數字換底線，網路名稱大寫、含非 `A-Z0-9_/` 字元的加單引號，節點依元件與腳號的**數字**順序排；值與公差中的 `µ` 寫成 `u`、其他非 ASCII 的每個位元組寫成 `?`。`exportNetlist` 依 `format` 分派；匯出對話框多一個格式選單（副檔名與 KiCad 相同：`.net`、`.alg`、`.asc`、`.frp`）。 | `netlist-formats.oracle.test.ts`：12 個專案 × 4 種格式現場執行 kicad-cli 逐字比對，**48 項中 45 項完全相同**。**已知差異（3 項，已在測試中明列）**：Allegro 的 `$PACKAGES` 在 kit-dev-coldfire-xilinx_5213、One-Air-Max、CM5_MINIMA_3 三個專案上，kicad-cli 只列同名封裝組的**第一個**元件（例如 CONN_1 只寫 ALLPST101，CLKOUT101、GND101 不見；它們仍在 `$A_PROPERTIES` 與 `$NETS`），其他 9 個專案同樣的分組卻全部列出；比對這些元件的 kicadxml 內容只差 tstamp 與圖紙屬性，**沒找到規則**，我們把它們全部列出。測試在這三個專案上只比對 `$PACKAGES` 以外的段落，`$PACKAGES` 檢查名稱相同且 kicad-cli 列出的元件都在我們的輸出裡。**未做**：`spice`／`spicemodel` 仍是舊的簡化版（見 STATUS）；KiCad S-expr 與 XML 見 D12A-82。 |
| D12A-82 | **KiCad 格式網表（`kicadsexpr`、`kicadxml`）對齊 kicad-cli 10.0.8**（`sch-tools/netlist-kicad.ts`；取代舊的 `connectivityToNetlist` 簡化版，`exportNetlist` 的預設格式）：兩種格式在 KiCad 內共用同一棵節點樹，XML 的屬性在 S-expression 是 `(名稱 "值")` 子節點、文字內容接在後面，所以先建樹再各自序列化（XML 文字跳脫 `& < >`，屬性值另外跳脫 `"`、換行 `&#xA;`、`\r`、tab）。實測規則：(1) **標頭**：`source`、`date`、`tool "Eeschema 10.0.8"`，每張圖紙一個 `sheet`（頁碼、名稱路徑、tstamps）加標題欄（title、company、rev、date、source＝檔名、9 個 comment；空文字在 S-expr 省略內容）；(2) **元件**：圖紙依有效頁碼（`effectivePages`）、同一圖紙內依參考編號用 KiCad 的 `StrNumCmp`（不分大小寫、數字段比數值、數字對非數字比字元）；多單元符號只列一次，主符號＝uuid 最小者、欄位取自它，`tstamps` 先列其餘單元（檔案順序）再列主符號；`value`、`footprint`、`datasheet`、`description` 只有非空才寫（`Datasheet` 的 `~` 視為空、`Description` 去頭尾空白；必要欄位名稱不分大小寫，後出現的覆蓋）；`fields` 先是自訂欄位（依檔案順序、可重複）、再 Footprint、Datasheet、Description；`libsource`（有 `lib_name` 的符號庫別名是空的、零件名稱用 `lib_name`）；`property` 依序為自訂欄位、`Sheetname`、`Sheetfile`、父圖 `sheet` 的其他使用者欄位、`exclude_from_bom`、`exclude_from_board`、`dnp`（無值）、庫符號的 `ki_keywords`、`ki_fp_filters`；`units` 的腳位依 x 遞增、y 遞減排序；(3) **不輸出到電路板（`on_board no`）的符號**：XML 版列出（含網路節點），S-expr 版**不列元件也不列網路節點**，但 libparts 仍包含它們的零件（CM5_MINIMA_3 的 `Compute-Module-4_H1.5mm` 只被這類符號使用，kicad-cli 仍輸出）；S-expr 版另外在 components 後面多一個空的 `groups` 與 `variants`；(4) **libparts**：不重複的（庫、零件）依位元組排序，含 `description`、`docs`、`footprints/fp`（`ki_fp_filters` 依空白拆開）、`fields`（Reference、Value、Footprint、Datasheet、Description、其他非 `ki_` 欄位）、`pins`（腳號不重複、自然排序、名稱 `~` 寫空字串、沒腳位就省略 `pins`）；(5) **libraries**：用到的庫別名中，在**專案** `sym-lib-table` 裡的才列（`logical` 與原樣的 `uri`），否則是空的 `(libraries)`；(6) **nets**：名稱用自然排序（S-expr 保留 `{slash}` 跳脫並以跳脫後的名稱排序，XML 還原後排序）；`code`＝它在排序後清單中的名次，**含沒有腳位的有名稱網路與有標籤的 bus（兩者佔編號但不輸出）**；節點依元件、腳號的位元組順序；`pinfunction`＝`<腳位名稱>_<腳號>`（空白換底線，名稱空或 `~` 就省略）；`pintype` 是原始腳位型別，腳位所在連線上有「不連接」標記時加 `+no_connect`；網路類別依專案 `netclass_assignments`、再 `netclass_patterns`（萬用字元或 regex，必須整串符合；`priority` 小的優先），都沒有是 `Default`。**連線引擎的對應修正（`eda-core/connectivity/schematic.ts`，ERC 與其他網表共用）**：`SchPinRef.noConnect`、`SchConnectivity.pinlessNets`；「不連接」標記只在那條連線上**剛好一個元件腳位**時才標到腳位（標記接在多腳位連線末端，例如 CM5 的 GND 排，不標任何腳位）；標記在另一層 sheet pin 上，也只在子圖的網路上剛好一個腳位時才標；bus：有標籤的 bus 佔一個網路編號，階層標籤的 bus 只在父圖的 bus 沒有區域／全域標籤時才算，且每條父 bus 只算名稱排序第一個。匯出對話框多了「KiCad XML（.xml）」，並把專案的 `sym-lib-table` 傳進去。 | `netlist-kicad.oracle.test.ts`：12 個專案 × 2 種格式現場執行 kicad-cli 比對，**24 項全過**（比對前先正規化檔頭日期與來源路徑）；pic_programmer 另在 Chromium 以匯出對話框實際寫出兩種檔案，內容與 kicad-cli 輸出逐字相同。`sch-tools.test.ts` 另有單元測試（XML 跳脫、`on_board no` 在兩種格式的差異、`+no_connect` 規則、不依賴 Node 全域物件）。**未逐字相同的差異（4 類，已在測試明列、沒有隱藏）**：① 多單元符號的 `tstamps` 順序：KiCad 依內部 R-tree 走訪順序，無法重現 → 兩邊排序後比（ecc83-pp、kit-dev-coldfire、tinytapeout-demo、CM5_MINIMA_3）；② 單元裡**位置重疊的堆疊腳位**的順序取決於 `std::sort` 與 uuid，我們用模擬 libstdc++ 的 `stdSort` 重現大部分但不是全部 → 兩邊當集合比；③ `video` 的網路 `code` 整個偏移 117（網路名稱、節點、順序都相同）：KiCad 在 `+3.3V` 之前還有 117 個不輸出的條目，推測是 bus 成員網路，但實際數量對不起來（成員名稱去重後 74），**來源沒查明** → 只在 video 忽略 `code`；④ `multichannel_mixer` 的 libparts 裡 kicad-cli 多輸出幾個空的 `Field42` 欄位（來源沒查明）→ 只在該專案忽略。**未做**：`spice`／`spicemodel`（需要模擬模型推斷，仍是舊的簡化版，與 kicad-cli 不同）。 |
| D12A-83 | **偏好設定的編輯器頁面從任何 KiCad 程式都能用**：先前每個程式只註冊自己的頁面（`Schematic Editor/*` 只在原理圖編輯器、`Symbol Editor/*` 只在符號編輯器），從專案管理員、封裝編輯器、PCB 編輯器（或另一個編輯器）開 Preferences，另一個編輯器底下的頁都是灰色、點不開，看起來像整組不見。KiCad 的偏好設定是全域的，任何程式開啟都能改所有頁。做法：`kicad-ui/preferences.ts` 新增 `sharedEditorPages(settings)`，用同一組設定鍵（`kicad.sch.display`、`kicad.sch.grids`、`kicad.sch.editing`、`kicad.sch.toolbars`、`kicad.sch.fieldTemplates`、`kicad.sym.*`、`kicad.colors`）建出原理圖與符號編輯器的 11 個頁面，`implementHotkeyDialogs` 把它們當底，程式自己傳入的頁面（連到編輯器即時狀態，按 OK 後立即重畫）取代同名頁；兩個編輯器的預設工具列（`SCH_TOOLBAR_DEFAULTS`、`SYM_TOOLBAR_DEFAULTS`）移到 kicad-ui 共用，不再各程式寫一份。封裝編輯器與 PCB 編輯器開 Preferences 時展開的群組改成自己的（`Footprint Editor`、`PCB Editor`；它們底下的頁屬於 Phase 14／15，還沒做，維持灰色），先前誤用 `Schematic Editor`。**限制**：設定存在瀏覽器的 localStorage，同一個瀏覽器內的視窗透過 storage 事件同步；從別的程式改了設定後，已開著的原理圖／符號編輯器視窗要等收到 storage 事件或重新開啟才套用（不是每個設定都即時重畫）。`Schematic Editor/Data Sources`、`Simulator` 仍未做（灰色）。 | `shared-pages.test.ts`（11 個頁面路徑與頁面樹相符、兩個編輯器各自的預設工具列）；Chromium 實測：專案管理員、符號編輯器、PCB 編輯器、封裝編輯器、原理圖編輯器開 Preferences 都能點 `Schematic Editor` 與 `Symbol Editor` 底下的 11 頁；在專案管理員改 Schematic Editor › Display Options › Show hidden pins 並按 OK，再開原理圖編輯器的同一頁，選項已勾選。 |
| D12A-84 | **ERC 補上六條規則，以手寫的合成原理圖對照 kicad-cli 10.0.8**（`sch-tools/erc-symbols.ts`、`erc-wires.ts`、`erc.ts`、`erc-settings.ts`）：官方示範專案沒有觸發這些規則，改在 `sch-tools/fixtures/erc/` 放 31 個只含單一情境的 `.kicad_sch`（版本 20260306，每個 `(pin "N" (uuid …))` 都寫出來，否則 kicad-cli 每次產生隨機 UUID、比對簽章對不上），專案檔把所有規則設成 warning，`erc-synthetic.oracle.test.ts` 逐檔跑 `kicad-cli sch erc` 並與 `runErc` 比對（31／31 一致）。實測得到的規則：①`missing_input_pin`、`missing_bidi_pin`、`missing_power_pin`：多單元符號有單元沒放，且沒放的單元（或共用單元 0）含該型別腳位，說明為 `Symbol U1 has input pins in units [ B, C ] that are not placed`（與既有 `missing_unit` 同一個條件，每種型別各報一次）；②`stacked_pin_name`：腳號含 `[` 或 `]` 但不是 `[a,b-c]` 的格式（沒有成對括號、空內容、範圍的前綴不同或起點大於終點）；③`ground_pin_not_ground`：同一個符號有電源腳接到名稱像接地的網路時，其他名稱像接地的電源腳也必須在接地網路；名稱像接地＝含 `GND`（不分大小寫），或剛好是 `VSS`、`VSSA`、`EARTH`（腳位名稱與網路名稱同一個判斷，網路名稱取最後一段）；④`undefined_netclass`：指令標籤（Directive Label）或標籤的 `Netclass` 欄位用到專案沒定義的網路類別，預設嚴重度 error，說明為 `Netclass X is not defined`，項目描述為 `Directive Label [Net Class X]`；⑤`unconnected_wire_endpoint`：指令標籤放在導線端點也算接上（原本漏算，兩端都有指令標籤的導線會多報兩個端點）；⑥`pin_not_connected`：隱藏的電源腳位（隱含網路名稱）只有在整個網路沒有別的腳位（電源符號的腳位不算）、標籤、圖紙腳位時才報，同名的隱藏腳位、可見腳位或全域標籤都算接上；導線只接到它而另一端懸空仍然報。這些改動後 12 個官方專案 × 2 種設定的 ERC 仍然全部一致（`oracle.test.ts`、`eda-core/oracle.test.ts`）。 | **仍然不一致或沒做**：(1) 同一個 net 有多支同型別腳位時，`pin_to_pin` 配對、`power_pin_not_driven` 選哪一支、只差大小寫的 `similar_labels` 的項目順序，KiCad 取決於內部指標順序；合成原理圖裡 KiCad 選檔案裡較前面的、官方專案裡我們現在選較後面的才對得上，翻過來會讓 `multichannel_mixer`、`One-Air-Max` 對不上，所以維持現狀、`g_var2`、`g_var3`、`h_two`、`h_hid3` 只比其他規則（`ORDER_AMBIGUOUS`）；(2) 與全域標籤同名的隱藏電源腳位：kicad-cli 把孤立的全域標籤報成 `label_dangling`，我們報 `isolated_pin_label`（只有這種組合）；(3) 這幾條規則在合成原理圖也會觸發，但沒有還原出規律，測試中不比對：`simulation_model_issue`、`extra_units`、`unit_value_mismatch`、`bus_entry_needed`、`bus_label_syntax`、`bus_to_bus_conflict`、`bus_definition_conflict`、`conflicting_netclasses`；(4) `lib_symbol_mismatch` 需要和函式庫內的符號逐項比對，未做。 |
| D14-1 | **封裝編輯器的焊盤與圖形幾何對齊 `kicad-cli fp export svg`**（`fp-editor/scene.ts`、`eda-core/geom/pad.ts`、`eda-core/extract/footprint.ts`）：以 kicad-cli 10.0.8 輸出的 SVG 當幾何基準，逐個比對填色外框、圓、有寬度的線的外框聯集與文字錨點（SVG 的原點由含文字的外框決定，所以先取讓最多個圖元重合的位移再比）。實測得到的規則：(1) **焊盤的 `(at)` 是鑽孔中心**；`(drill … (offset x y))` 是**銅形狀**相對孔的偏移，且偏移跟著焊盤旋轉（`padGeometry` 加上 `vRotate(offset, rotation)`，證據：TO-92_HandSolder）；(2) **阻焊與錫膏邊距**：沒有銅層的焊盤（只在 paste 或 mask 層）不套邊距；錫膏 ratio 是**各軸分開**的（絕對值＋ratio×該軸尺寸，ratio 為負時縮小並夾在 0）；(3) **自訂焊盤**：圖元的線寬要計入（線段以圓端膠囊展開、封閉圖形依 `fill` 填滿或只畫輪廓）；多邊形頂點裡的 `(arc …)` 要展開成折線（`readPts`）；起點等於終點的三點弧是整圓；(4) 圓角矩形每個圓角至少 6 段；(5) **文字**：封裝編輯器**不展開** `${REFERENCE}`、`${VALUE}`，F.Fab 上的使用者文字直接顯示原字串；`fp_text_box` 畫外框與文字；(6) 長度為 0 的線畫成直徑等於線寬的圓點；(7) 弧以 0.003 mm 的弦高誤差取樣。 | `scene.oracle.test.ts`（需要 `WEBOS_TEST_KICAD_CLI`；`FP_SVG_SAMPLES=20000` 跑完整 15,468 個官方封裝，約 4 分鐘）、`scene.test.ts`（10 項）、`pad-custom.test.ts`（3 項）。第一次完整執行有 7 筆不符；修好整圓弧（Diode_Bridge_Round_D9.0mm）、自訂焊盤多邊形的弧（ST_PowerFLAT_HV-8_5x6mm）、`fp_text_box`（Raytac_MDBT42Q）後剩 4 筆，現在 **15,468 個封裝全部通過，只有 1 筆已知例外**：Symbol_CC-Attribution_CopperTop_Big／Small 是**測試**漏算（有填色又有描邊的封閉輪廓、填色圓的描邊半徑沒計入元素清單），已改測試；SLA704XM 是 **kicad-cli SVG 繪圖器的特例**（半徑 0.01、線寬 0.12 的空心圓被畫成 `<circle r=0.07>` 再描邊 0.12，外緣 0.13，圖形本身只到 0.07；其他半徑大於等於線寬一半的圓都照原樣畫），測試在這種圓上模擬繪圖器，編輯器不照畫；**已知例外**：Astrocast_AST50127-00 的 F.Mask 多邊形自交（頂點 (17.49,-0.05)、(17.51,-0.01) 互相穿過），kicad-cli 的外框頂邊是 -0.01、右緣 17.50，我們保留原頂點（差 0.04 mm，沒有做多邊形簡化；簡化是推測的原因，沒有另外驗證），測試以 `KNOWN` 明列。**未做**：KiCad 的 Newstroke 向量字型（現用 `sch-tools` 的文字排版，字形外框與筆畫不同，只比對錨點與長度）；倒角焊盤（`chamfered`）在 `padOutline` 仍未展開。 |
| D14-2 | **封裝編輯器框架（14-A）：Appearance 面板、下拉選單、訊息面板、Selection Filter**（`apps/footprint-editor`、`kicad-ui/board-appearance.ts`、`fp-editor/appearance.ts`）：版面取自 `rec-fp.sh` 在 KiCad 10.0.8 錄到的畫面（1400×900）：左 Properties、右 Appearance 與 Selection Filter、上方格點／縮放／作用層三個下拉、底部訊息面板（Footprint Name、Library、Pads、Doc、Keywords）。Appearance 面板有 Layers／Objects 兩個分頁、Inner layers 列、Layer Display Options（非作用層：一般、變暗、隱藏；焊盤與形狀的不透明度）、Presets 與 Viewports 兩個下拉（各有 Save／Delete 項目，名稱用對話框輸入）；設定存進瀏覽器設定，重新開啟還原；`View › Panels › Appearance` 對應 `pcbnew.Control.showLayersManager`。作用層預設 `F.Silkscreen`、格點預設 0.5 mm；縮放值依 KiCad 的換算 `px/mm = Zoom × 90 / 25.4`；Selection Filter 的版面與 `Locked items` 預設不勾（`FP_FILTER_LAYOUT`）。畫面的色彩與繪製順序來自 `kicad10/colors/default.json` 與 `fp-editor/layers.ts` 的 `DRAW_ORDER`。 | `appearance.test.ts`（4 項）、`canvas.test.ts`（3 項）、`selection-filter.test.ts`（封裝編輯器版面與 `locked`）；Chromium 實測：開啟 SOIC-8 後切層、眼睛開關、不透明度、非作用層三種顯示、存取 Presets 與 Viewports 並重新載入還原、縮放與格點下拉。**不是實測值（來源是記憶，必須在之後以錄製確認）**：Presets 的內容（`LAYER_PRESETS`）、格點清單（`PCB_GRIDS_MM`）、縮放階層（`ZOOM_STEPS`）；**Zoom to Fit 只是近似**：KiCad 10.0.8 在 SOIC-8 的縮放是 11.67，我們是 9.01，五個封裝的比值（1.7～2.7）不一致，沒找到 KiCad 的外框規則，現在用不含 Value 文字的外框加 0.5 的邊距。**14-B 已補上（見 D14-3～D14-7）**：Selection Filter 各勾選框、可編輯的 Properties 面板、上／左／右三條工具列（左右兩側的 JSON 後來已錄到）；畫布上方「Editing REF** from board…」資訊列只在從電路板開啟時出現，開啟函式庫檔案時不適用。 |
| D14-3 | **封裝編輯器的編輯運算對齊 KiCad 10.0.8（14-B）：選取、旋轉、翻面、鏡射、複製貼上、刪除、復原重做**（`fp-editor/edit.ts`、`fp-editor/items.ts`、`apps/footprint-editor/controller.ts`）：每個運算先在 KiCad 10.0.8 的封裝編輯器以 xdotool 操作、存檔，結果存成 `fp-editor/fixtures/kicad-edit/*.txt`（`scripts/kicad10-ui/dialogs/rec-fpedit*.sh` 錄、`scripts/kicad10-ui/export-fpedit.py` 匯出），再要求本地運算算出同樣的物件。**單選的樞紐**：旋轉＝物件自己的位置（焊盤／文字／欄位＝錨點、線＝起點、圓與弧＝圓心、矩形與多邊形與貝茲＝外框中心）；翻面和旋轉相同，只有**多邊形**改以第一個頂點為軸。**多選**（實測）：**翻面（F）繞原點 (0,0)**，所以多個焊盤翻面後 X 不變、Y 對調（兩個焊盤、焊盤加文字都量過）；**鏡射（Mirror H／V）與旋轉繞選取範圍外框中心並吸到目前格點**（外框不含 Reference／Value 欄位，但欄位仍會跟著動；0.5 mm 格點平手時進位）。`edit.ts` 的 `flipPivot`、`mirrorPivot`、`selectionPivot` 各是一條規則。旋轉步進取自 Editing Options 的 `Step for rotate commands`（預設 90°）；角度折疊（Keep Upright 文字 mod 180、焊盤 [0,360)）、弧翻面後維持順時針、矩形旋轉與翻面後 start 取左上 end 取右下（鏡射不會）都照錄製。選取語意：點擊＝取代、Shift＝加入、Ctrl＝切換、Ctrl+Shift＝移除，框選相同；Selection Filter 取消勾選的類別選不到。 | `edit.oracle.test.ts`（49 項，逐一對照 `kicad-edit/` 的錄製：單物件的 Rotate／Flip／Mirror、角度折疊、框選與依序點選焊盤的多選）；`controller.draw.test.ts`；`items.test.ts`。**沒量到的**：旋轉非 90° 的步進只驗證了公式（沒有錄製）；貝茲曲線多選；自訂焊盤的旋轉。 |
| D14-4 | **拖曳移動（14-B）**：只有**已選取**的物件拖得動（沒選取的物件上按住拖曳是框選，錄製 `drag-sel*`、`drag-pad*`、`ds1`–`ds8`）。游標離按下點超過 **20 px** 才算拖曳（實測 19 px 沒動、22 px 開始）。按下那一點畫出水平、垂直與兩條 ±45° 的導引線（畫面上的洋紅虛線，`main.ts` 的 `drawOverlay`）：游標到最近一條導引線的垂直距離在 **35 px**（`GUIDE_PX`）以內就投影到那條線上，再吸格點；**實測 32 px 會吸、37.5 px 不會，確切門檻沒量到**。被抓住的物件的錨點移到這個目標，所有選取的物件移動同樣的位移（所以抓取點在焊盤內的偏移在被導引線抓到時不影響結果：`(−6,0)` 的焊盤從 `(−6,0)` 拖到 `(−3,2)` 落在 `(−3.5, 2.5)`）。關掉 Editing Options 的 Constrain 就沒有導引線；熱鍵 `M` 的移動沒有導引線（`guideSnap`、`updateMove`）。 | `controller.draw.test.ts` 的拖曳套件 6 項（涵蓋 ds1–ds8、`drag-sel-edge`、`drag-two`、`drag-pad`）；Chromium 實測（`fp5.cjs`）：拖曳落點 (−3.5, 2.5) 與錄製一致、未選取時拖曳只框選。**沒量到的**：吸附的確切門檻、縮放不是 44.37 px/mm 時門檻是否以像素或毫米計（我們以像素）。 |
| D14-5 | **繪圖工具對齊 KiCad 10.0.8（14-B）：線、矩形、圓、弧、多邊形、焊盤、文字**（`apps/footprint-editor/controller.ts`、`draw.ts`、`text-dialog.ts`）：**共通**：每個畫出的物件是一個復原步驟；圖形的 stroke 是 `(type default)`，多邊形是 `(type solid)` 加 `(fill yes)`；線寬依作用層的類別取自 Graphics Defaults（預設：絲印 0.1、銅 0.2、Edge.Cuts 0.05、Courtyard 0.05、Fab 0.1、其他 0.1）；選單／工具列啟動的工具要等第一次點擊才開始，熱鍵啟動的線從當下游標開始；工具不會自己結束：**Esc 第一次只丟掉進行中的物件、第二次才離開工具**；`Ctrl+Shift+A`／`Ctrl+Shift+C` 在封裝編輯器不會啟動弧與圓（通用動作優先：A 是取消全選、C 沒有作用），這點照錄製（`d-arc-hk`、`d-circle-hk`、`hk-arc2`、`hk-circle2`）。**線**：連續畫，在最後一點再按一次結束這一串；「Constrain actions to H, V, 45」開著時終點鎖 H／V／45°（`snap45`：|dx| > 2.414·|dy| 取水平、反之取垂直、其餘取斜線的較長邊）；**Shift 沒有作用（`d-line-shift`、`d-rect-shift`）；Ctrl（含 Ctrl+Shift）是自由游標，不鎖角度也不吸格點（`d-line-ctrl`、`d-line-cs`）**。**矩形**：兩次點擊；**Ctrl 畫正方形，邊長取較長的一邊，且不吸格點**（`d-rect-ctrl`，終點 (2.9778, 3.9778)）。**圓**：圓心加半徑點。**弧**：圓心、起點（定半徑與起始角）、終點（只取角度）；游標繞圓心連續累計掃角（所以可轉過 180°，`a-s90`…`a-sm270`、`a-s90back`）；一次跳到正對面（180°）存成 −180°；**掃角（約束開著時）吸到 45° 的倍數**，9.5°、18.4° 吸成 0 所以不畫弧、26.6°–63.4° 存成 45°（`a-j10`…`a-j63`）；**第一次移動就跳到吸附後 ≥ 90° 的正向角度時走另一側**（+90° 存成 −270°；`a-j72`、`a-j80`、`d-arc5`；負向跳躍照常：−45° 存成 −45°，`a-jm45`），之後每一步照常累計（`d-arc4`、`d-arc6`）；存檔順序一律順時針（逆時針的交換 start 與 end）。**多邊形**：一直點擊；45° 模式下頂點之間補折點（水平或垂直段與 45° 斜線兩條路徑取與前一段轉角較小的，平手軸向在前；`polyLeader`）；`End` 閉合（加上閉合折點並去掉共線頂點）、`BackSpace` 刪掉最近一次點擊加入的頂點（連同它的折點）、`Esc` 丟掉整個多邊形、在最後一點再按一次也閉合。**焊盤**：預設是通孔圓角矩形（`thru_hole roundrect`，1.27 × 1.27、孔 0.8、圓角比例 0.15，取自 `d-pad` 的錄製），編號從已有的最大尾數往後數並**跳過已用的**（已有 1、3 時新增得到 2，再一個得到 4）。**文字**：第一次點擊（熱鍵則立刻）開對話框，預設值取自 Graphics Defaults 的作用層類別（粗體＝線寬恰好是字高 1/5、斜體取自類別、Keep upright 預設關、水平靠左垂直靠下，B. 層預設鏡像）；按 OK 後文字跟著游標走、再點一下放下；Keep upright 關掉時寫 `(unlocked yes)`（在 `(at)` 後面）。 | `controller.draw.test.ts`（51 項）逐項對照 `d-*`、`hk-*`、`a-*` 的錄製：線（含 `d-line-diag`、`-esc`、`-tool-end`、各層寬度）、矩形（含 Ctrl 正方形）、圓、弧（平滑累計 7 項、第一次跳躍 9 項 `a-j10`…`a-jm45`、`d-arc4/5/6`）、多邊形（Esc、BackSpace、End）、焊盤、文字（5 項）；`draw.test.ts`（純函式）；Chromium 實測（`fp4.cjs`）六種工具從選單與熱鍵啟動。**沒量到的**：Shift／Ctrl 對圓、弧、多邊形的作用（只量了線與矩形；弧的 45° 吸附在 Ctrl 時我們不吸，是推測）；弧第一次跳到 +90° 與 +180° 之間（例如 +135°）：照「吸附後 ≥ 90° 走另一側」推測，沒有錄製（量過的第一次跳躍：−45°、−90°、−180°、+45°、+90° 與 63°、72°、80° 等中間角度）、`(layer "…" knockout)` 的寫法（Knockout 勾選時，依 KiCad 的格式推測，沒有錄製）、`incWidth`／`decWidth`（`Ctrl+↑／↓` 改線寬）、`arcPosture`（`/`）尚未實作。 |
| D14-6 | **封裝編輯器的 Properties 與訊息面板可編輯、可選取過濾、工具列來自錄製（14-B）**（`apps/footprint-editor/props.ts`、`kicad-ui/fpedit.ts`、`kicad-ui/kicad10/toolbars/fpedit-toolbars.json`）：左側 Properties 面板依選取物件顯示 KiCad 10.0.8 的分組與列（沒選＝Footprint；焊盤＝Pad，含圓形、圓角矩形、倒角矩形、NPTH、橢圓孔、Post-machining、Backdrill、Teardrops 的變化；線段、矩形、圓、弧、多邊形、曲線、文字、欄位；完整表格見 `kicad10/panels/properties.md` 的「封裝編輯器」一節），每一列都能直接修改，一次修改是一個復原步驟；多選時只列共有的列、值不同顯示 `<...>`、修改套用到全部。Keep Upright 在檔案裡是反向的（關掉＝`(unlocked yes)`）。底部訊息面板的欄位與格式照 `kicad10/panels/messages.md`（焊盤面積取 3 位小數去掉結尾的 0；多選同種類 `[名稱, 數量]`、混合 `Selected Items | N (Pad: 1, Rectangle: 1)`）。Selection Filter（Locked items、Text、Vias、Graphics、Rule Areas、Other items）現在真的過濾點選與框選；上方、左側、右側三條工具列用 `rec-fpedit.sh` 在 KiCad 勾選 Customize toolbars 取得的 JSON 建立，圖示是依 KiCad 10 的外觀手繪的 SVG 路徑（`icons.ts`），不是 KiCad 的原始圖檔。 | `props.test.ts`（16 項：各種焊盤變化的列、修改後的檔案內容、多選 `<...>`、訊息面板各種選取）、`selection-filter.test.ts`；Chromium（`fp3.cjs`）：選取、旋轉、復原重做、刪除、全選標題 `5 objects selected`、複製貼上；偏好設定對話框截圖。**沒做／沒量到的**：多選的 `Selected 2D Area`、`Selected Length`（算法沒有量到）；自訂焊盤的 Area（只加錨點與多邊形圖元，沒有做聯集）；貝茲的 Length 用 23 段折線近似（我們 3.9082、KiCad 3.9081）；編輯點（選取單一物件時畫的白色方塊）只畫出來、還不能拖曳改形狀；Long Click 的「Clarify selection」選單沒做；上方工具列的 Line mode 三個鈕（Free／90°／45°，`pcbnew.EditorControl.lineMode*`）還沒接上動作——目前只由 Editing Options 的 Constrain 勾選控制（勾選＝45°、取消＝自由）。 |
| D14-7 | **封裝編輯器的偏好設定頁：Editing Options、Footprint Defaults、Graphics Defaults（14-B）**（`kicad-ui/fp-prefs.ts`、`kicad-ui/style.css`）：版面、預設值與下拉選項照 KiCad 10.0.8 的錄製（`kicad10/dialogs/preferences/fp-editing*.txt`、`fp-fpdefaults.txt`、`fp-gfxdefaults*.txt`）；頁面放在 `kicad-ui`，所以從專案管理員或其他編輯器開啟偏好設定也能改（延續 D12A-83）。**Editing Options**：`Constrain actions to H, V, 45 degrees`（預設開，繪圖與拖曳會讀）、`Step for rotate commands`（預設 90°）、`Arc editing mode`（三個選項，預設 Keep center, adjust radius）、`Left Click Mouse Commands` 說明、`Magnetic pads`／`Magnetic graphics`（照 KiCad 預設勾選但停用，尚未實作）。**Footprint Defaults**：新增封裝預設的欄位（Reference designator `REF**`＋顯示＋層 `F.Silkscreen`、Value＋顯示＋層 `F.Fab`）與預設文字項目（表格，預設 `${REFERENCE}` 在 `F.Fab`，可新增、刪除）。**Graphics Defaults**：Silk／Copper／Edge／Courtyard／Fab／Other 六類的線寬、文字寬、高、粗細與斜體，加上 Dimension 預設；繪圖工具與文字對話框的預設值就是讀這裡。數值存進使用者設定，載入時正規化（範圍夾住、型別不對用預設）。 | `fp-prefs.test.ts`（9 項：預設值、正規化、存取、`parseMm`、頁面註冊）；Chromium 實測：偏好設定樹的 Footprint Editor 下 Editing Options、Footprint Defaults、Graphics Defaults 可選，截圖版面正常（沒有逐像素對照 KiCad 的截圖）。**尚未實作（仍是 ✗，錄製已在 `kicad10/dialogs/preferences/fp-*.txt`）**：Display Options、Grids、Origins & Axes、Colors、Toolbars、User Layer Names 六頁；**Footprint Defaults 還沒套用到「New Footprint」**（14-C 做）；Arc editing mode 儲存了但封裝編輯器沒有編輯點拖曳可套用。 |
