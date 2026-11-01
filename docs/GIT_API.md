# Git API 合約（Phase 21）

這份文件是 git-service、Gateway 與前端 App 之間的合約；三方各自實作，改動請同步修改此檔。實作細節與決策記錄在 DECISIONS.md（D21-*）。

## 0. 共通規則

- 所有端點在 `/api/git/*`，需要登入；變更狀態的請求（POST／PUT／PATCH／DELETE）需帶 `X-Requested-With: webos`（與其他 API 相同）。唯一例外是 `POST /api/git/webhook/{id}`（以密鑰驗證，見 §6）。
- `repo` 一律是 VFS 目錄路徑（例如 `user:/projects/blink`），由 git-service 以 `vfs.RealDir` 解析並檢查權限：讀取類操作需 read、會改動工作目錄或 `.git` 的操作需 write。不可傳實體路徑。
- 錯誤格式：HTTP 狀態碼 + `{"error":"<code>","message":"<人類可讀>","detail":{…}}`。`code` 有：`bad_request`（400）、`forbidden`（403）、`not_found`（404）、`not_a_repo`（409）、`unsafe_repo`（409，`detail`＝`{file,key,value,reason}`，UI 應提供「隔離危險設定」按鈕呼叫 `POST /api/git/quarantine`）、`conflict`（409，操作造成合併衝突，`detail.files`）、`dirty`（409，工作目錄有會被覆寫的變更）、`too_large`（413）、`git_failed`（422，`detail.stderr` 截斷）、`timeout`（504）、`unavailable`（503，服務啟動中）。
- `rev` 可以是分支、標籤、完整或縮寫 SHA、`HEAD~2`、`v1.0^{commit}`；git-service 會驗證格式（見 `internal/git/safe/names.go`）。**所有讀取類端點都接受 `rev`，因此可以直接檢視任意 commit 或 tag 的內容，不需要 checkout。**
- 時間一律 RFC 3339（UTC）。大小限制：diff 單次回應最多 2 MiB 文字（超過 `truncated:true`）；`file` 預設最多 16 MiB。
- 需要時間較長的操作（clone、fetch、pull、push）是背景任務：回應 `202 {"job_id":"…"}`，進度走既有的 job-service（`/api/jobs/{id}` 與 WebSocket 的 `job.update`）。任務結果 `result` 見各端點。

## 1. 唯讀端點（GET）

| 端點 | 參數 | 回應 |
|---|---|---|
| `/api/git/status` | `repo` | `{branch, head, detached, upstream, ahead, behind, state, files[]}`；`state` 為 `merge｜rebase｜cherry-pick｜revert｜null`；`files[]`＝`{path, orig_path?, index, worktree, conflicted}`，`index`／`worktree` 是單字元：`M A D R C T ? U .` |
| `/api/git/refs` | `repo` | `{head, branches[{name,sha,upstream,ahead,behind,current,subject,time}], remote_branches[{name,sha}], tags[{name,sha,target,annotated,message,tagger,time}], stashes[{index,message,time}]}` |
| `/api/git/graph` | `repo`, `all=1`（所有 ref，預設只有 HEAD）, `rev?`, `skip`, `limit`（預設 200、最多 2000）, `author?`, `grep?`, `pickaxe?`, `path?` | `{total?, rows[]}`；每列 `{sha, parents[], author{name,email}, time, subject, refs[{name,type:"head｜branch｜remote｜tag"}], lane, edges[{from,to,color}]}`。`lane` 是該 commit 圓點的欄位；`edges` 是「這一列到下一列」之間要畫的線段（欄位編號與顏色索引），由伺服器計算，客戶端只負責繪製與虛擬捲動 |
| `/api/git/commit` | `repo`, `rev` | `{sha, parents[], author{name,email,time}, committer{…}, message, refs[], files[{path,old_path?,status,additions,deletions,binary}], stats{files,additions,deletions}}` |
| `/api/git/diff` | `repo`, `mode=worktree｜staged｜commit｜range`, `rev?`（commit 模式）, `base?`＋`rev?`（range 模式，兩個 commit／tag 之間）, `path?`, `context`（預設 3）, `ignore_ws=1` | `{files[{path, old_path?, status, binary, additions, deletions, hunks[{header, old_start, old_lines, new_start, new_lines, lines[{t:"ctx｜add｜del｜meta", o?, n?, text}]}]}], truncated}`；`o`／`n` 是舊／新檔行號 |
| `/api/git/tree` | `repo`, `rev`, `path?`（預設根目錄） | `{rev_sha, path, entries[{name,type:"blob｜tree｜symlink｜submodule",mode,size?,sha}]}` |
| `/api/git/file` | `repo`, `rev`, `path`, `download=1?` | 原始位元組；`Content-Type` 依副檔名／內容判斷、`X-Git-Blob-Sha` 標頭；超過上限 413 `too_large` |
| `/api/git/blame` | `repo`, `rev?`, `path` | `{lines[{n, sha, author, time, subject?, text}], commits{sha:{author,time,subject}}}` |
| `/api/git/filelog` | `repo`, `path`, `rev?`, `limit`, `skip` | 與 graph 的列相同但沒有 lane（跟隨改名） |
| `/api/git/search` | `repo`, `q`, `type=message｜author｜pickaxe｜content`, `rev?`, `limit` | `{results[{sha,subject,author,time,path?,line?,text?}]}`；`pickaxe` 是 `git log -S`，`content` 是 `git grep` |
| `/api/git/resolve` | `repo`, `rev` | `{sha, type:"commit｜tag｜tree｜blob", target?, ref?}`，供 UI 的「檢視 commit／tag」輸入框驗證 |
| `/api/git/remotes` | `repo` | `{remotes[{name,url,push_url?}]}`（網址已去除任何帳密） |
| `/api/git/submodules` | `repo` | `{submodules[{path,url,sha,state:"ok｜uninitialized｜modified｜unsafe_url"}]}`（只讀） |
| `/api/git/gitignore` | `repo`, `path?`（預設根目錄） | `{path, content}` |
| `/api/git/conflict` | `repo`, `path` | `{base?, ours, theirs, merged}`：三個階段的內容（文字）與帶衝突標記的目前內容 |

## 2. 變更端點（POST，JSON 本文，`repo` 在本文中）

`stage{paths[]}`、`unstage{paths[]}`、`discard{paths[]}`（還原工作目錄；需 `confirm:true`）、`stage-patch{patch, reverse?}`（以 `git apply --cached [-R]` 套用 hunk／行級選取，客戶端依 diff 的行組出 unified patch；伺服器驗證 patch 只涉及 repo 內合法路徑）、`commit{message, amend?, sign_off?}`（作者身分取自登入使用者的 git 設定檔 §5，沒有則 `name=<user id>`, `email=<id>@webos.local`）、`checkout{ref｜sha｜tag, create?, force?}`（`tag`／`sha` 會進入 detached HEAD）、`branch/create{name,start?,checkout?}`、`branch/delete{name,force?}`、`branch/rename{old,new}`、`tag/create{name,rev?,message?}`（有 `message` 就是 annotated）、`tag/delete{name}`、`merge{rev,mode:"ff｜no-ff｜ff-only",message?}`、`rebase{onto}`（只支援非互動式）、`cherry-pick{revs[]}`、`revert{rev}`、`reset{rev,mode:"soft｜mixed｜hard",confirm?}`、`stash{action:"push｜pop｜apply｜drop",index?,message?,include_untracked?}`、`continue{op}`／`abort{op}`／`skip{op}`（`op`＝`merge｜rebase｜cherry-pick｜revert`）、`resolve{path,content}`（寫入並 stage，用於三方合併編輯器）、`gitignore{path?,content}`（PUT 亦可）、`remote/add{name,url}`、`remote/remove{name}`、`remote/set-url{name,url}`、`init{repo,branch?}`、`quarantine{repo}`（移除不安全的 repo 設定，回傳被移除的項目）。

背景任務（回 `202 {job_id}`）：

| 端點 | 本文 | 任務 `result` |
|---|---|---|
| `POST /api/git/clone` | `{url, dest, branch?, tag?, depth?, credential_id?}`（`dest` 必須不存在，其父目錄需 write） | `{repo, head}` |
| `POST /api/git/fetch` | `{repo, remote?, prune?, tags?, credential_id?}` | `{updated[{ref,old,new}]}` |
| `POST /api/git/pull` | `{repo, remote?, branch?, mode:"ff-only｜merge｜rebase", credential_id?}` | `{head, updated}` |
| `POST /api/git/push` | `{repo, remote?, branch?, set_upstream?, tags?, force_with_lease?, credential_id?}` | `{pushed[{ref,old,new}]}` |

`url` 的規則見 `internal/git/safe/remote.go`（https、ssh、`user@host:path`、`<volume>:/path` 的本機 bare repo）。

## 3. 憑證（GET／POST／DELETE `/api/git/credentials`）

每位使用者各自的憑證，加密後存放（AES-256-GCM，主金鑰在資料目錄的 `git/secret.key`，權限 0600，首次使用時產生；也可由環境變數 `WEBOS_GIT_SECRET_KEY` 提供）。

- `GET` → `{credentials[{id,label,kind:"https-token｜ssh-key",host?,username?,fingerprint?,public_key?,created}]}`——**永遠不回傳密鑰本身**。
- `POST {kind:"https-token", label, host, username, secret}`：只有網址主機等於 `host` 的操作會取得這組帳密。
- `POST {kind:"ssh-key", label, secret}`（匯入私鑰，不得有 passphrase）或 `POST /api/git/credentials/ssh/generate {label}`（產生 ed25519，回傳公鑰供貼到 GitHub 的 deploy key／SSH keys）。
- `DELETE /api/git/credentials/{id}`。
- 密鑰不寫入日誌、不出現在錯誤訊息、不放在命令列；HTTPS 帳密只經由單一 git 行程的環境變數（askpass），SSH 私鑰只以 0600 暫存檔存在於該次操作期間。

## 4. 指定 repo 的自動同步

使用者登錄「要追蹤的遠端 repo」，系統在遠端有新 commit 時自動同步到本機。

- `POST /api/git/sync` `{name, url, dest, mode:"mirror｜track", branch?, interval_seconds, credential_id?, auto_pull?, webhook?}`：建立並立刻開始初次 clone（背景任務）。`interval_seconds` 預設 300、最小 30。`mode=track`：本機是一般 repo，同步時 fetch，且在 `auto_pull` 且工作目錄乾淨、可 fast-forward 時更新目前分支；否則只 fetch 並標示 `behind`。`mode=mirror`：bare repo，`fetch --prune` 所有分支與標籤。永遠不做破壞性操作（不 reset、不 force、不覆寫本機變更）；無法 fast-forward 時狀態為 `diverged`，交給使用者。`webhook:true` 時回應會帶一次性顯示的 `webhook_secret`。
- `GET /api/git/sync` → `{syncs[{id,name,url,dest,mode,branch,interval_seconds,credential_id?,auto_pull,webhook,state:"cloning｜idle｜syncing｜error｜diverged",last_checked,last_synced,last_error?,head,remote_head,ahead,behind,created}]}`。
- `PATCH /api/git/sync/{id}`（可改 `name,interval_seconds,credential_id,auto_pull,branch,paused`）、`DELETE /api/git/sync/{id}`（只刪設定；`?delete_files=1` 另刪本機目錄，需要 write）、`POST /api/git/sync/{id}/now`（立即檢查並同步）、`GET /api/git/sync/{id}/history` → `{events[{time,trigger:"poll｜webhook｜manual",old_head,new_head,new_commits,result:"updated｜up_to_date｜diverged｜error",message?}]}`。
- **偵測新 commit**：每個到期的 sync 先以 `git ls-remote` 取得遠端 ref，與上次記錄比較；只有變動時才 fetch（省流量與記憶體）。
- **Webhook**：`POST /api/git/webhook/{id}`，不需登入；驗證 GitHub 的 `X-Hub-Signature-256`（HMAC-SHA256）、Gitea 的 `X-Gitea-Signature`，或 GitLab 的 `X-Gitlab-Token`（與建立時的 `webhook_secret` 比較，常數時間）；通過才觸發 `sync now`；有速率限制；回 202。對外暴露需要反向代理（docs/DEPLOY.md）。
- **事件**：狀態變化以 WebSocket 事件 `git.sync` 推送給該 sync 的擁有者：`{id,name,state,old_head?,new_head?,new_commits?,error?}`（沿用 `/ws` 既有的事件匯流排，主題 `git.sync.<owner>`）。
- 同步以建立者的身分執行（每次執行前重新檢查 VFS 權限）；擁有者被刪除或失去 `dest` 的權限時，同步暫停並標示 `error`。
- git-service 因此是 `always`（要有排程器），與 PLAN 原本的 on_demand 不同，決策見 D21-*。

## 5. 使用者的 git 身分

`GET／PUT /api/git/identity` → `{name,email}`，存在 git-service 的資料庫（每位使用者一筆），commit 時以 `GIT_AUTHOR_*`／`GIT_COMMITTER_*` 環境變數傳入；不讀寫任何 git 全域設定檔。

## 6. 服務與設定

- `services/git-service/service.yaml`：`runtime: process`、`start_mode: always`（排程器需要）、`health: grpc`、`depends_on: [fs-service, job-service]`、`memory_mb: 24`、`memory_limit_mb: 256`、`used_by_apps: [git]`。
- 設定（`internal/common/config.go` 的 `git:` 區塊，同時更新 `docs/config.example.yaml`）：`binary: git`、`allow_http: false`、`allow_private_hosts: false`、`max_output_mb: 64`、`op_timeout: 2m`、`network_timeout: 10m`、`sync.min_interval: 30s`、`sync.max_syncs_per_user: 20`、`sync.concurrency: 2`、`webhook.rate_per_min: 30`。
- 容器映像需要 `git` 與 `openssh-client`（Dockerfile 安裝）。
- 安全：一切 git 呼叫只經過 `internal/git/safe`（見其套件註解）。含惡意 hook／設定的 repo 不得執行任何程式碼（`internal/git/safe/safe_test.go` 與 service 層的端到端測試）。
