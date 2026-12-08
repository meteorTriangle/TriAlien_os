# 部署指南（Docker Compose）

WebOS 以 Docker Compose 部署：一個映像、兩個容器——`gateway`（HTTP／WebSocket、驗證、靜態前端）與 `manager`（service-manager，以 `process` 驅動在容器內啟停 fs／job／sys／term／eda 服務）。兩者共用同一個資料目錄，gRPC Unix socket 在 `data/run/`。

> 為什麼 service-manager 還在：Compose 不提供閒置自動停止、App 開關連動、引用計數與全域記憶體預算，這些仍由 service-manager 負責（見 PLAN §5.1）。Compose 只負責「把 Gateway 與 service-manager 打包、重啟、限資源」。

## 1. 快速開始

需要 Docker Engine 與 Compose v2（目前使用者在 `docker` 群組）。

```bash
scripts/install.sh --admin alice            # 建 .env、建置映像、啟動、建立管理員（密碼互動輸入）
scripts/install.sh --kicad --lan --admin alice   # 需要 EDA 匯出／DRC／ERC：用內含 kicad-cli 的映像；對區網開放
```

完成後開 `http://127.0.0.1:3056`。KiCad 官方符號庫與封裝庫在啟動時於背景下載（見 §2.1）。常用指令：

```bash
docker compose ps
docker compose logs -f gateway manager
docker compose exec gateway /app/bin/gateway useradd -groups admin,users <帳號>   # 密碼從 stdin 讀
docker compose up -d --build            # 更新程式後重新建置並啟動
docker compose down                     # 停止（資料目錄保留）
```

建置容器解析不了 DNS（主機用 systemd-resolved 的 127.0.0.53 時常見，錯誤像 `lookup proxy.golang.org: i/o timeout`）時加 `--host-build-network`，或在 `.env` 設 `WEBOS_BUILD_NETWORK=host`。

## 2. 設定（.env）

範例見 [`.env.example`](../.env.example)，每一項都有註解。重點：

| 變數 | 預設 | 說明 |
|---|---|---|
| `WEBOS_BIND`／`WEBOS_PORT` | `127.0.0.1`／`3056` | 對外綁定。給同機反向代理用就維持 127.0.0.1；區網直接連用 `0.0.0.0` |
| `WEBOS_DATA_DIR` | `./data` | SQLite、使用者檔案、socket；可指向 USB SSD。須由 `WEBOS_UID:WEBOS_GID` 擁有 |
| `WEBOS_RUNTIME_BASE` | `debian:bookworm-slim` | 換成 `kicad/kicad:10.0.8` 即內含 kicad-cli（約 3.5 GB；EDA 匯出與檢查才需要） |
| `WEBOS_GATEWAY_MEM`／`WEBOS_MANAGER_MEM` | `256m`／`1536m` | 容器記憶體上限 |
| `WEBOS_GATEWAY_TRUST_PROXY`／`…_CIDRS` | `false`／空 | 信任哪些代理傳來的標頭，見 §5 |
| `WEBOS_COOKIE_SECURE` | `false` | 經 HTTPS 時設 `true` |
| `WEBOS_KICAD_LIBS` | 空（＝`symbols,footprints`） | 部署時下載的 KiCad 官方函式庫：`all` 另含 3D 模型（10.0.8：7,256 個 STEP，下載 663 MB、解開 3.4 GB，安裝時另需約 0.7 GB 暫存放壓縮檔）、`none` 不下載，見 §2.1 |
| `WEBOS_KICAD_LIBS_VERSION` | `10.0.8` | 函式庫版本（GitLab 的 tag），預設與映像中的 kicad-cli 相同 |

其餘進階設定（volume、上傳上限、任務保留、記憶體預算…）用 YAML：把檔案掛進兩個容器並以 `-config` 指定，欄位見 [`config.example.yaml`](./config.example.yaml)。

資料目錄的擁有者不是 `WEBOS_UID` 時，容器內服務會寫入失敗；`scripts/install.sh` 會警告。容器以非 root、唯讀根檔案系統、`cap_drop: ALL`、`no-new-privileges` 執行，`/tmp` 是 64 MB 的 tmpfs（大的暫存檔，例如 EDA 匯出的專案暫存，放在 `data/tmp/`）。

### 2.1 KiCad 官方函式庫

`docker compose up -d` 會同時執行一次性的 `kicad-libs` 服務：從 `gitlab.com/kicad/libraries` 下載 `kicad-symbols`、`kicad-footprints`（`WEBOS_KICAD_LIBS=all` 時另含 `kicad-packages3D`）的 `WEBOS_KICAD_LIBS_VERSION` 版，放到 `<資料目錄>/kicad/`，配置與 KiCad 安裝後的 `/usr/share/kicad` 相同：

| 路徑 | 內容 |
|---|---|
| `symbols/*.kicad_sym` | 符號庫（repo 中每個符號一個檔，依 KiCad 安裝時的規則合併，與官方安裝的檔案逐位元組相同） |
| `footprints/*.pretty/` | 封裝庫 |
| `3dmodels/*.3dshapes/` | 3D 模型（`all` 才有；KiCad 10 的模型庫只有 STEP，沒有 WRL）。沒裝時封裝編輯器的 3D 預覽會說明「沒有安裝 KiCad 官方 3D 模型庫」 |
| `template/sym-lib-table`、`template/fp-lib-table` | 預設的全域庫表（`${KICAD10_SYMBOL_DIR}`、`${KICAD10_FOOTPRINT_DIR}`） |
| `.webos/manifest.json`、`.webos/symbols-index.json` | 已安裝的版本與 SHA-256、符號索引（原理圖編輯器的符號選擇器用） |

- 第一次約 25 MB 下載、解開後約 400 MB，一分鐘內完成；之後每次 `up` 發現已是同一版本就立即結束。換版本只要改 `WEBOS_KICAD_LIBS_VERSION` 再 `docker compose up -d`。
- 不擋其他服務啟動；下載失敗（例如沒有網路）重試 3 次後放棄，網路恢復後再執行 `docker compose up -d`。進度：`docker compose logs -f kicad-libs`；已安裝的版本：`docker compose run --rm kicad-libs /app/bin/kicad-libs -status`。
- 在 WebOS 中是唯讀的 `kicad:` 磁碟（檔案管理員可瀏覽、複製到自己的目錄）；原理圖編輯器把 `${KICAD10_SYMBOL_DIR}` 等變數解析到這裡。
- 壓縮檔只經 HTTPS 取得；解壓時拒絕路徑穿越、絕對路徑、多個頂層目錄，只留下函式庫檔案與 `LICENSE.md`（連結與其他檔案略過）。
- 授權：CC-BY-SA 4.0，含設計使用例外（用這些庫做的電路與電路板不受 CC-BY-SA 約束）；`LICENSE.md` 與函式庫放在一起。不需要時設 `WEBOS_KICAD_LIBS=none`，並刪除 `<資料目錄>/kicad/`。
- 不在備份中（可重新下載）；還原後執行一次 `docker compose up -d` 即可。

## 3. 升級

```bash
git pull   # 或換上新的原始碼
scripts/backup.sh                       # 升級前先備份
docker compose up -d --build
```

資料庫結構遷移在服務啟動時自動執行；較舊的程式不會開啟較新的資料庫（會拒絕啟動），所以降版要還原備份。

## 4. 備份與還原

```bash
scripts/backup.sh                       # 寫到 <資料目錄>/backups/webos-<時間>.tar.gz，不需停機
scripts/backup.sh /mnt/usb/webos.tar.gz # 指定輸出位置
scripts/restore.sh /mnt/usb/webos.tar.gz --force   # 停止服務 → 寫回 → 重新啟動
```

- **內容**：所有 `*.db`（auth、jobs、eda…）以 `VACUUM INTO` 取得一致快照；`data_dir` 內的檔案（預設 volume `home`、`shared` 在其中，含 `.trash`）；位於 `data_dir` 之外的 volume 根目錄。
- **不含**：`run/`（socket）、`.webos-cache/`（可重建的轉檔快取）、`tmp/`、`backups/`、`kicad/`（可重新下載的 KiCad 官方函式庫）；符號連結與特殊檔案會略過（結尾訊息會列出筆數）。
- **還原**：只能在服務停止時執行（偵測到 service-manager socket 還在線上就拒絕）；目標已有資料需要 `--force`，備份中同名的檔案會被覆寫、備份裡沒有的檔案不會被刪除。封存檔內的路徑會檢查，含 `..`、絕對路徑、符號連結或未知 volume 的封存會被拒絕。
- 備份檔含密碼雜湊與使用者檔案，請妥善保管；備份**沒有加密**。
- 直接用 CLI：`docker compose exec gateway /app/bin/gateway backup -o /data/backups/x.tar.gz`、`gateway restore [-force] <檔>`。

## 5. 反向代理與 HTTPS

Gateway 本身只講 HTTP，HTTPS 一律由前面的代理終結。三種做法：

### 5.1 內建 Caddy（自動憑證）

```bash
scripts/install.sh --https webos.example.com --email you@example.com
```

等同在 `.env` 設 `WEBOS_DOMAIN`、`WEBOS_BIND=127.0.0.1`、`WEBOS_GATEWAY_TRUST_PROXY=true`、`WEBOS_GATEWAY_TRUST_PROXY_CIDRS=172.30.0.10`、`WEBOS_COOKIE_SECURE=true`，並以 `docker compose --profile https up -d` 啟動 Caddy（設定在 [`deploy/caddy/Caddyfile`](../deploy/caddy/Caddyfile)）。需要 80／443 能從公網連到這台主機、網域的 DNS 指向它。Caddy 容器有固定位址 `172.30.0.10`，Gateway 只信任這個位址。區網內沒有公開網域時，把 Caddyfile 的站台位址換成 `https://<主機>` 並加 `tls internal`（瀏覽器需信任 Caddy 的自簽 CA）。

### 5.2 主機上的 nginx／cloudflared

代理在主機上、連到 `127.0.0.1:3056`（已發布的埠）時，Gateway 看到的來源是 Docker 橋接的閘道位址 `172.30.0.1`，所以：

```
WEBOS_GATEWAY_TRUST_PROXY=true
WEBOS_GATEWAY_TRUST_PROXY_CIDRS=172.30.0.1
WEBOS_COOKIE_SECURE=true
```

nginx 範例（WebSocket、大檔上傳／下載不可被緩衝或限制）：

```nginx
server {
    listen 443 ssl;
    server_name webos.example.com;
    # ssl_certificate …; ssl_certificate_key …;
    client_max_body_size 0;
    location / {
        proxy_pass http://127.0.0.1:3056;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;   # map $http_upgrade $connection_upgrade { default upgrade; '' close; }
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;
        proxy_buffering off;
        proxy_read_timeout 3600s;
    }
}
```

Cloudflare Tunnel（`cloudflared` 在主機）把服務指到 `http://localhost:3056` 即可；Gateway 採用 `CF-Connecting-IP`。

### 5.3 信任代理的規則（重要）

- 只有「直接連線的對端」在 `trust_proxy_cidrs`（或為 loopback）內，才會採用 `CF-Connecting-IP`／`X-Forwarded-For`／`X-Forwarded-Proto`；`X-Forwarded-For` 由右往左略過受信任的位址，取第一個不受信任者（最左側可被用戶端偽造，不採用）。
- 來源 IP 用於登入失敗的指數退避鎖定；`X-Forwarded-Proto: https` 讓 Cookie 標 `Secure`。
- **不要**把 `0.0.0.0/0` 或整個 Docker 網段列入——任何人都能偽造來源 IP 繞過鎖定。只列代理本身的位址。
- 區網其他機器直接連已發布的埠時，Linux 的 DNAT 會保留真實來源位址，不會落入 `172.30.0.1`；這一點依賴 Docker 預設的 iptables 行為，**未在多主機環境實測**，改用 `userland-proxy` 或 rootless Docker 時請重新確認。

### 5.4 Git webhook 的對外暴露（選用）

Git 應用程式的「指定 repo 自動同步」預設以輪詢偵測新 commit，不需要任何對外開放。若要讓 GitHub／Gitea／GitLab 在 push 時立刻通知，需要讓它們連得到 `POST https://<網域>/api/git/webhook/<sync id>`（建立 sync 時勾選 webhook，密鑰只顯示一次）：

- 這是 Gateway 唯一不需要登入也不需要 `X-Requested-With` 的寫入端點，靠 `X-Hub-Signature-256`／`X-Gitea-Signature`／`X-Gitlab-Token` 驗證；反向代理**只需**放行這個路徑（例如 nginx 的 `location ~ ^/api/git/webhook/[0-9a-f]{16}$`），其餘路徑仍照原本方式保護。
- 本文上限 1 MiB；Gateway 有全域限流，git-service 另有每個 sync 的限流（`git.webhook.rate_per_min`）。簽章錯誤與不存在的 id 回應相同（401）。
- 它只觸發一次「立即檢查」，重放請求無害。GitHub 的 Payload URL 請用 `application/json`、Secret 填建立時顯示的密鑰；GitLab 的 Secret token 填同一個密鑰。
- 區網內的 Gitea／GitLab 若要被同步（clone／fetch）而不是只發 webhook，需要設定 `git.allow_private_hosts: true`（以及明文 http 時的 `git.allow_http: true`）；這會放寬 SSRF 防護，請自行評估。

## 6. 記憶體與浸泡測試

```bash
scripts/measure-memory.sh               # 原生二進位：on_demand 服務全部停止時的常駐總量，與依序開啟 App 的記憶體曲線
docker stats --no-stream                # 容器的實際用量
WEBOS_SOAK_PASSWORD=… scripts/soak.sh -u <測試帳號> -d 86400 -i 60 -p <測試專案>   # 24 小時浸泡，輸出每小時增長量
```

`soak.sh` 會上傳／下載／刪除暫存檔並定期送出 `eda.export`，請對測試用堆疊執行。實測數字與限制見 [PROGRESS.md](./PROGRESS.md) 的 Phase 9。

## 7. 容器部署的限制

- **終端機服務**在容器內執行 shell，只看得到容器的檔案系統（映像內容與 `/data`），這是權限最小化的結果；要操作主機請另用 SSH。
- **系統監控**的 CPU／記憶體／溫度來自 `/proc`／`/sys`，在容器內多半反映整台主機；磁碟只含 `/data` 與各 volume 所在的檔案系統。
- **`runtime: docker` 的服務**（Freerouting、LibreOffice 轉檔等選配項目）需要 service-manager 能存取 Docker Engine。預設的 Compose 部署**不**把 `docker.sock` 掛進任何容器（那等於給予主機 root）；要使用這類服務，請改用 §8 的原生部署，或自行承擔風險掛載 socket（此時 manager 容器內的 `${SOCKET_DIR}`／`${DATA_DIR}` 必須與主機上的路徑相同，因為 Docker 依主機路徑掛載）。驅動已實作（DR-11），目前還沒有使用它的服務。
- **資源硬上限**：容器內沒有 systemd，`svcmgr.resource_limits: auto` 會退回 RSS 取樣；原生部署有 systemd 時改用 transient scope 由 kernel 強制（DR-10）。
- **kicad-cli**：`kicad/kicad` 官方映像在本機驗證的是 amd64。RPi4（arm64）請確認映像提供該架構，否則使用預設映像（沒有 kicad-cli，`eda.export` 會回報找不到）。
- 多架構建置：`docker buildx build --platform linux/arm64,linux/amd64 -t webos:local .`。

## 8. 原生部署（systemd，替代方案）

不用容器時仍可用 systemd 使用者服務：`scripts/install-service.sh`（單元檔在 [`deploy/systemd/`](../deploy/systemd/)）。它與 Compose 部署用同一份程式與設定，但不能同時執行（同一個埠與資料目錄）。
