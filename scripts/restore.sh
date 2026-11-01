#!/usr/bin/env bash
# 還原：停止服務 → 以一次性容器把備份寫回資料目錄 → 重新啟動。
# 用法：scripts/restore.sh <備份檔.tar.gz> [--force]
#   資料目錄已有資料時需要 --force（備份中同名的資料庫與檔案會被覆寫；備份裡沒有的檔案不會被刪除）。
set -euo pipefail
cd "$(dirname "$0")/.."

FILE=${1:?用法：scripts/restore.sh <備份檔.tar.gz> [--force]}
shift || true
FORCE=()
[[ "${1:-}" == --force ]] && FORCE=(-force)
[[ -f "$FILE" ]] || { echo "找不到 $FILE" >&2; exit 1; }
ABS=$(cd "$(dirname "$FILE")" && pwd)/$(basename "$FILE")

PROFILE=()
grep -q '^WEBOS_DOMAIN=.' .env 2>/dev/null && PROFILE=(--profile https)
docker compose --profile https stop
# 無論還原成功與否都要把服務啟動回來（失敗時資料目錄維持原狀）。
trap 'docker compose "${PROFILE[@]}" up -d' EXIT
docker compose run --rm --no-deps -v "$ABS":/in/backup.tar.gz:ro gateway /app/bin/gateway restore "${FORCE[@]}" /in/backup.tar.gz
echo "已還原並重新啟動。"
