#!/usr/bin/env bash
# 量測常駐記憶體（RSS）與服務啟動時間：
#   1. Gateway + service-manager + always 服務（on_demand 服務全部停止）的常駐總量（目標 < 150 MB）；
#   2. 依序開啟 App（acquire lease）後的記憶體曲線與各服務的啟動時間。
# 使用暫存資料目錄，不影響正式部署；只統計本腳本啟動的行程。
# 用法：scripts/measure-memory.sh [bin 目錄，預設 bin]
set -euo pipefail
cd "$(dirname "$0")/.."

BIN=$(cd "${1:-bin}" && pwd)
T=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$T"' EXIT
export WEBOS_DATA_DIR=$T/data WEBOS_SOCKET_DIR=$T/run WEBOS_GATEWAY_LISTEN=127.0.0.1:18085 WEBOS_LOG_LEVEL=warn
export WEBOS_BIN_DIR=$BIN WEBOS_SERVICES_DIR=$PWD/services
URL=http://127.0.0.1:18085
C=(-s -b "$T/cj" -c "$T/cj" -H 'X-Requested-With: webos')

echo 'password-alice' | "$BIN/gateway" useradd alice >/dev/null
"$BIN/gateway" 2>"$T/gw.log" &
GW=$!
"$BIN/service-manager" 2>"$T/mgr.log" &
MGR=$!
for _ in $(seq 100); do curl -sf "$URL/healthz" >/dev/null && break; sleep 0.1; done
curl "${C[@]}" -o /dev/null -d '{"username":"alice","password":"password-alice"}' "$URL/api/auth/login"
sleep 3 # 等 always 服務啟動並穩定

rss_kb() { awk '/VmRSS/{print $2}' "/proc/$1/status" 2>/dev/null || echo 0; }
report() { # $1 標題
	local total=$(( $(rss_kb "$GW") + $(rss_kb "$MGR") )) line
	printf '%s\n  %-18s %7.1f MB\n  %-18s %7.1f MB\n' "$1" gateway "$(echo "$(rss_kb "$GW")/1024" | bc -l)" service-manager "$(echo "$(rss_kb "$MGR")/1024" | bc -l)"
	for p in $(ps -o pid= --ppid "$MGR"); do
		name=$(basename "$(ps -o args= -p "$p" | awk '{print $1}')")
		kb=$(rss_kb "$p")
		total=$((total + kb))
		printf '  %-18s %7.1f MB\n' "$name" "$(echo "$kb/1024" | bc -l)"
	done
	printf '  %-18s %7.1f MB\n\n' "TOTAL" "$(echo "$total/1024" | bc -l)"
}

report "== on_demand 服務全部停止 =="
for svc in $(curl "${C[@]}" "$URL/api/services" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(d.services.map(s=>s.id).join(' '))"); do
	S=$(date +%s.%N)
	R=$(curl "${C[@]}" -d "{\"lease_id\":\"mem-$svc\",\"ttl_seconds\":300}" "$URL/api/services/$svc/acquire")
	E=$(date +%s.%N)
	printf '開啟 %s：HTTP 往返 %.2fs，manager 回報啟動 %s ms\n' "$svc" "$(echo "$E - $S" | bc -l)" "$(echo "$R" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(d.last_start_ms??'?')")"
	sleep 1
	report "== 開啟 $svc 之後 =="
done
