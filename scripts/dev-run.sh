#!/usr/bin/env bash
# 開發用：建置並啟動 Gateway 與 service-manager（由它啟停各服務），Ctrl+C 全部結束。
# 用法：scripts/dev-run.sh [--vite]
#   --vite  另外啟動 Vite 開發伺服器（http://localhost:5173，/api 與 /ws 代理到 Gateway，修改前端即時生效）
# 環境變數：WEBOS_DATA_DIR（預設 ./data）、WEBOS_GATEWAY_LISTEN（預設 0.0.0.0:3056）、WEBOS_GATEWAY_TRUST_PROXY（預設 1，同機 cloudflared 用）、WEBOS_CONFIG（設定檔，可省略）
# 第一次使用請先建立管理員：
#   bin/gateway useradd -groups admin,users admin   （密碼從標準輸入讀取）
set -euo pipefail
cd "$(dirname "$0")/.."

export WEBOS_DATA_DIR=${WEBOS_DATA_DIR:-$PWD/data}
export WEBOS_GATEWAY_LISTEN=${WEBOS_GATEWAY_LISTEN:-0.0.0.0:3056}
export WEBOS_GATEWAY_TRUST_PROXY=${WEBOS_GATEWAY_TRUST_PROXY:-1}
export WEBOS_WEB_DIR=${WEBOS_WEB_DIR:-$PWD/web/dist}
export WEBOS_LOG_FORMAT=${WEBOS_LOG_FORMAT:-text}
CONFIG=()
[[ -n "${WEBOS_CONFIG:-}" ]] && CONFIG=(-config "$WEBOS_CONFIG")
VITE=0
[[ "${1:-}" == "--vite" ]] && VITE=1

make build
if [[ ! -d web/node_modules ]]; then (cd web && npm ci); fi
if [[ $VITE == 0 ]]; then (cd web && npm run build); fi

trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true' EXIT INT TERM

bin/gateway "${CONFIG[@]}" &
sleep 0.3
# 所有服務（always 的立即啟動，on_demand 的如 eda-service 在需要時才啟動）都由 service-manager 依 services/*/service.yaml 管理。
bin/service-manager "${CONFIG[@]}" &

echo
echo "WebOS 執行中：http://$WEBOS_GATEWAY_LISTEN   （資料目錄 $WEBOS_DATA_DIR）"
if [[ $VITE == 1 ]]; then
	(cd web && WEBOS_GATEWAY="http://$WEBOS_GATEWAY_LISTEN" npx vite --host 127.0.0.1) &
	echo "Vite 開發伺服器：http://127.0.0.1:5173"
fi
echo "按 Ctrl+C 結束。"
wait
