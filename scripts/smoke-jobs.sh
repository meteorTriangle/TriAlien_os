#!/usr/bin/env bash
# Phase 5 驗收：以實際二進位檔驗證
#   1. 一個連線造成的檔案變動，另一個 WebSocket 連線會收到；
#   2. 長任務（demo.sleep）透過 WebSocket 回報進度並可取消；
#   3. job-service 重啟後，排隊中的任務繼續執行。
# WebSocket 客戶端使用 Node 內建 WebSocket（Node >= 22）。
# 用法：scripts/smoke-jobs.sh [bin 目錄，預設 bin]
set -euo pipefail

cd "$(dirname "$0")/.."
BIN=$(cd "${1:-bin}" && pwd)
T=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$T"' EXIT
export WEBOS_DATA_DIR=$T/data WEBOS_SOCKET_DIR=$T/run WEBOS_GATEWAY_LISTEN=127.0.0.1:18082 WEBOS_LOG_LEVEL=warn
export WEBOS_BIN_DIR=$BIN WEBOS_SERVICES_DIR=$T/services
# 所有服務都由 service-manager 依 manifest 啟動（Gateway 經 ServiceClient 連線，R3）。
cp -r services "$T/services"
URL=http://127.0.0.1:18082
C=(-s -b "$T/cj" -c "$T/cj" -H 'X-Requested-With: webos')

echo 'password-root' | "$BIN/gateway" useradd -groups admin,users root
"$BIN/gateway" 2>"$T/gw.log" &
sleep 0.5
"$BIN/service-manager" 2>"$T/mgr.log" &
MGR=$!
# 只看 service-manager 的子行程（開發機上可能另有正式部署的同名行程）。
pids() { ps -o pid=,args= --ppid "$MGR" 2>/dev/null | awk -v b="$BIN/$1" '$2==b {print $1}'; }
for _ in $(seq 50); do curl -sf "$URL/healthz" >/dev/null && break; sleep 0.1; done

step() { printf '%-44s' "$1"; }
step "login"; curl "${C[@]}" -o /dev/null -w '%{http_code}\n' -d '{"username":"root","password":"password-root"}' "$URL/api/auth/login"
COOKIE=$(awk '$6=="webos_session"{print $6"="$7}' "$T/cj")

# 背景 WebSocket 監聽：把收到的訊息逐行寫入檔案
cat >"$T/ws.mjs" <<'EOF'
const [url, cookie, origin, out] = process.argv.slice(2);
import { appendFileSync } from 'node:fs';
const ws = new WebSocket(url, { headers: { Cookie: cookie, Origin: origin } });
ws.onopen = () => appendFileSync(out, '{"type":"open"}\n');
ws.onmessage = (e) => appendFileSync(out, e.data + '\n');
ws.onclose = (e) => appendFileSync(out, JSON.stringify({ type: 'close', code: e.code }) + '\n');
EOF
node "$T/ws.mjs" "ws://127.0.0.1:18082/ws" "$COOKIE" "$URL" "$T/ws.log" &
for _ in $(seq 50); do grep -q open "$T/ws.log" 2>/dev/null && break; sleep 0.1; done
sleep 1 # 等上游串流建立

step "mkdir shared:/hello (another connection)"; curl "${C[@]}" -o /dev/null -w '%{http_code}\n' -d '{"path":"shared:/hello"}' "$URL/api/fs/mkdir"
step "upload user:/a.txt";  printf 'x' | curl "${C[@]}" -o /dev/null -w '%{http_code}\n' --data-binary @- "$URL/api/fs/upload?path=user:/a.txt"
sleep 0.5
step "ws got fs events"; grep '"type":"fs"' "$T/ws.log" | tr '\n' ' '; echo

step "submit demo.sleep 30s"
ID=$(curl "${C[@]}" -d '{"type":"demo.sleep","params":{"seconds":30}}' "$URL/api/jobs" | sed -E 's/.*"id":"([0-9a-f]+)".*/\1/')
echo "$ID"
sleep 2
step "ws progress updates"; grep -c "\"id\":\"$ID\".*\"state\":\"running\"" "$T/ws.log"
step "latest progress"; grep "\"id\":\"$ID\".*\"state\":\"running\"" "$T/ws.log" | tail -1 | grep -o '"progress":[0-9.e-]*'
step "cancel"; curl "${C[@]}" -o /dev/null -w '%{http_code}\n' -X POST "$URL/api/jobs/$ID/cancel"
sleep 0.5
step "ws final state"; grep "\"id\":\"$ID\"" "$T/ws.log" | tail -1 | grep -o '"state":"[a-z]*"'

step "queue 2 x 3s jobs, kill -TERM job-service (manager restarts it)"
A=$(curl "${C[@]}" -d '{"type":"demo.sleep","params":{"seconds":3}}' "$URL/api/jobs" | sed -E 's/.*"id":"([0-9a-f]+)".*/\1/')
curl "${C[@]}" -o /dev/null -d '{"type":"demo.sleep","params":{"seconds":3}}' "$URL/api/jobs"
sleep 0.5
JOB=$(pids job-service)
kill -TERM $JOB
while kill -0 $JOB 2>/dev/null; do sleep 0.05; done
echo "state after stop: $(sqlite3 "$T/data/jobs.db" "select state from jobs where id='$A'" 2>/dev/null || echo '(sqlite3 cli not installed)')"
for _ in $(seq 200); do
	S=$(curl "${C[@]}" "$URL/api/jobs/$A" | grep -o '"state":"[a-z]*"' || true)
	[[ $S == '"state":"succeeded"' ]] && break; sleep 0.1
done
step "job $A after restart"; echo "$S (new pid $(pids job-service), was $JOB)"
step "registry has job"; curl "${C[@]}" "$URL/api/registry" | grep -o '"name":"job"' || echo missing
step "ws still connected (no close)"; grep -c '"type":"close"' "$T/ws.log" || true
