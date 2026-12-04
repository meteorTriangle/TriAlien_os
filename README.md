# TriAlien_os（WebOS）

自製的網頁作業系統：瀏覽器中有桌面、視窗、檔案管理員與各式 App；後端為 Go（Gateway＋gRPC 服務＋service-manager），前端為 TypeScript／Vite，可部署在 x86_64 與 Raspberry Pi 4（arm64）。

目前版本：見 [CHANGELOG.md](CHANGELOG.md)。開發規格見 [PLAN.md](PLAN.md)，進度與驗收見 [docs/PROGRESS.md](docs/PROGRESS.md)。

## 快速開始（Docker Compose）

```bash
scripts/install.sh --admin alice      # 建 .env、建置映像、啟動、建立管理員
# 開啟 http://127.0.0.1:3056
```

細節（HTTPS、反向代理、備份還原、kicad-cli 映像、部署時自動下載的 KiCad 官方函式庫）見 [docs/DEPLOY.md](docs/DEPLOY.md)。

## 從原始碼建置

需求：Go 1.26、Node.js 24、git（git-service 需要 ≥ 2.29）。

```bash
make build            # bin/
make web              # web/dist
make test             # go vet + go test
make web-test         # tsc + vitest
make build-all        # linux/amd64 與 linux/arm64
```

## 發行

```bash
git tag v1.0.0
make release          # dist/webos-<版本>-linux-{amd64,arm64}.tar.gz 與 SHA256SUMS
```

推送 `v*` tag 時，`.github/workflows/release.yml` 會自動執行測試、建置並建立 GitHub Release。

## 文件

| 文件 | 內容 |
|---|---|
| [docs/DEPLOY.md](docs/DEPLOY.md) | 部署 |
| [docs/SERVICES.md](docs/SERVICES.md) | 服務與 `service.yaml` |
| [docs/GIT_API.md](docs/GIT_API.md) | Git API 合約 |
| [docs/KICAD10_PARITY.md](docs/KICAD10_PARITY.md) | EDA 規格：KiCad 10 完整功能、介面與快捷鍵對齊 |
| [docs/KICAD10_HOTKEYS.md](docs/KICAD10_HOTKEYS.md) | KiCad 10 預設快捷鍵對照表 |
| [docs/DECISIONS.md](docs/DECISIONS.md) | 設計決策 |
| [docs/LICENSES.md](docs/LICENSES.md) | 第三方授權 |

## 授權

專案本身保留所有權利，見 [LICENSE](LICENSE)；第三方元件授權見 [docs/LICENSES.md](docs/LICENSES.md)。
