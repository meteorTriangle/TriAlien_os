#!/usr/bin/env bash
# 備份：在執行中的 gateway 容器內建立一致的快照（SQLite 以 VACUUM INTO，檔案逐一封存），不需停機。
# 用法：scripts/backup.sh [輸出檔，預設 <資料目錄>/backups/webos-<時間>.tar.gz]
# 內容與不備份的項目見 docs/DEPLOY.md「備份與還原」。備份檔含密碼雜湊與使用者檔案，請妥善保管。
set -euo pipefail
cd "$(dirname "$0")/.."

NAME=webos-$(date +%Y%m%d-%H%M%S).tar.gz
docker compose exec -T gateway sh -c 'mkdir -p /data/backups'
docker compose exec -T gateway /app/bin/gateway backup -o "/data/backups/$NAME"
if [[ -n "${1:-}" ]]; then
	docker compose cp "gateway:/data/backups/$NAME" "$1"
	docker compose exec -T gateway rm -f "/data/backups/$NAME"
	echo "已寫入 $1"
else
	echo "已寫入資料目錄的 backups/$NAME"
fi
