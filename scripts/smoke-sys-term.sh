#!/usr/bin/env bash
# Phase 6 ＋ R5 驗收：以實際二進位檔（gateway＋service-manager，服務全部由 manager 依 manifest 啟動）驗證
#   1. sys-service、term-service 為 on_demand：一開始沒有行程；
#   2. /ws 即時收到 sys-service 的系統數據（第一個訂閱者經 Gateway 的 ServiceClient 把它啟動）；
#   3. /ws/term（admin）能執行指令、正確處理視窗大小調整；非 admin 被拒絕；
#   4. pty session 開啟期間 term-service 回報使用中（lease self:term-service），超過 idle_timeout 也不被停止；
#   5. 所有 session／訂閱關閉並經過 idle_timeout（此腳本縮短為 3 秒）後，兩個服務的行程消失。
# WebSocket 客戶端使用 Node 內建 WebSocket（Node >= 22）。
# 用法：scripts/smoke-sys-term.sh [bin 目錄，預設 bin]
set -euo pipefail
cd "$(dirname "$0")/.."

BIN=$(cd "${1:-bin}" && pwd)
T=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$T"' EXIT
export WEBOS_DATA_DIR=$T/data WEBOS_SOCKET_DIR=$T/run WEBOS_GATEWAY_LISTEN=127.0.0.1:18083 WEBOS_LOG_LEVEL=warn
export WEBOS_BIN_DIR=$BIN WEBOS_SERVICES_DIR=$T/services
URL=http://127.0.0.1:18083
cp -r services "$T/services"
for s in sys-service term-service; do sed -i 's/^idle_timeout: .*/idle_timeout: 3s/' "$T/services/$s/service.yaml"; done
cat >"$T/config.yaml" <<'YAML'
sys:
  interval: 1s
term:
  shell: /bin/bash
  idle_timeout: 15m
YAML

echo 'password-root' | "$BIN/gateway" useradd -config "$T/config.yaml" -groups admin,users root
echo 'password-alice' | "$BIN/gateway" useradd -config "$T/config.yaml" alice
"$BIN/gateway" -config "$T/config.yaml" 2>"$T/gw.log" &
WEBOS_LOG_LEVEL=info "$BIN/service-manager" -config "$T/config.yaml" 2>"$T/mgr.log" &
MGR=$!
for _ in $(seq 100); do curl -sf "$URL/healthz" >/dev/null && break; sleep 0.1; done

# 只看 service-manager 的子行程（開發機上可能另有正式部署的同名行程，不能誤判）。
pids() { ps -o pid=,args= --ppid "$MGR" 2>/dev/null | awk -v b="$BIN/$1" '$2==b {print $1}'; }
step() { printf '%-52s' "$1"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
login() { # $1 user -> cookie string
	curl -s -c - -H 'X-Requested-With: webos' -d "{\"username\":\"$1\",\"password\":\"password-$1\"}" "$URL/api/auth/login" |
		awk '$6=="webos_session"{print $6"="$7}'
}
ROOT=$(login root)
ALICE=$(login alice)
svc() { # $1 service, $2 欄位（admin 看得到 leases）
	curl -s -H "Cookie: $ROOT" "$URL/api/services" |
		node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));const s=d.services.find(s=>s.id==='$1');console.log(s?s['$2']:'')"
}

cat >"$T/client.mjs" <<'JS'
const [mode, base, cookie] = process.argv.slice(2);
const ws = (path) => new WebSocket(base.replace('http', 'ws') + path, { headers: { Cookie: cookie, Origin: base } });
const timeout = setTimeout(() => { console.log('TIMEOUT'); process.exit(1); }, 15000);
if (mode === 'sys') {
  const c = ws('/ws');
  let n = 0, first;
  c.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type !== 'sys') return;
    first ??= Date.now();
    const s = m.sys;
    console.log(`sys #${++n} +${Date.now() - first}ms cpu=${s.cpu_percent.toFixed(1)}% cores=${s.cpu_cores.length} ` +
      `mem=${(s.memory.used_bytes / 2 ** 20).toFixed(0)}/${(s.memory.total_bytes / 2 ** 20).toFixed(0)}MiB ` +
      `load=${s.load_avg.join(',')} disks=${s.disks.map((d) => d.name).join(',')} ` +
      `temps=${JSON.stringify(s.temperatures)} net=${s.net.map((i) => `${i.name}:${i.rx_bytes_per_sec.toFixed(0)}B/s`).join(',')}`);
    if (n === 3) { clearTimeout(timeout); c.close(); }
  };
} else if (mode === 'term') {
  const c = ws('/ws/term?cols=100&rows=30');
  c.binaryType = 'arraybuffer';
  let out = '';
  const dec = new TextDecoder();
  const send = (s) => c.send(new TextEncoder().encode(s));
  c.onopen = () => {
    send('stty size; echo "user=$(id -un) term=$TERM"\n');
    setTimeout(() => { c.send(JSON.stringify({ type: 'resize', cols: 132, rows: 43 })); send('stty size\n'); }, 500);
    setTimeout(() => send('exit 5\n'), 1000);
  };
  c.onmessage = (e) => {
    if (typeof e.data === 'string') { console.log('control:', e.data); return; }
    out += dec.decode(e.data);
  };
  c.onclose = (e) => {
    clearTimeout(timeout);
    const sizes = [...out.matchAll(/^(\d+ \d+)\r?$/gm)].map((m) => m[1]);
    console.log('stty sizes:', sizes.join(' -> '));
    console.log((out.match(/user=\S+ term=\S+/) || ['no id output'])[0]);
    console.log('close code:', e.code);
  };
} else if (mode === 'hold') {
  // 開一個 session 並保持，直到行程被結束
  clearTimeout(timeout);
  const c = ws('/ws/term?cols=80&rows=24');
  c.onopen = () => console.log('session open');
} else if (mode === 'deny') {
  const c = ws('/ws/term');
  c.onerror = () => {};
  c.onclose = (e) => { clearTimeout(timeout); console.log('non-admin /ws/term closed, code', e.code); };
  c.onopen = () => console.log('UNEXPECTED: opened');
}
JS

step "sys/term have no process before first use"
[[ -z "$(pids sys-service)$(pids term-service)" ]] || fail "on_demand services should not be running"
echo "ok (sys=$(svc sys-service state), term=$(svc term-service state))"

echo "== /ws sys snapshots (interval 1s; first subscriber starts sys-service)"
node "$T/client.mjs" sys "$URL" "$ROOT"
echo "== /ws/term as admin (starts term-service)"
node "$T/client.mjs" term "$URL" "$ROOT"
echo "== /ws/term as non-admin"
printf '%-40s' "HTTP status"; curl -s -o /dev/null -w '%{http_code}\n' -H "Cookie: $ALICE" "$URL/ws/term"
node "$T/client.mjs" deny "$URL" "$ALICE"

echo "== R5: an open pty session keeps term-service in use"
node "$T/client.mjs" hold "$URL" "$ROOT" &
HOLD=$!
for _ in $(seq 100); do [[ "$(svc term-service leases)" == 1 ]] && break; sleep 0.1; done
TERM_PID=$(pids term-service)
step "lease while session open"; echo "leases=$(svc term-service leases) state=$(svc term-service state) pid=$TERM_PID"
[[ "$(svc term-service leases)" == 1 && -n "$TERM_PID" ]] || fail "term-service should hold a lease while a session is open"
sleep 6 # 兩倍 idle_timeout
step "after 2x idle_timeout with session open"
[[ "$(pids term-service)" == "$TERM_PID" ]] || fail "term-service was stopped while a session was open"
echo "still running (pid $TERM_PID)"
kill $HOLD; wait $HOLD 2>/dev/null || true
step "session closed: lease released"
for _ in $(seq 50); do [[ "$(svc term-service leases)" == 0 ]] && break; sleep 0.1; done
echo "leases=$(svc term-service leases) state=$(svc term-service state)"
step "term-service process gone after idle_timeout"
T0=$(date +%s.%N)
for _ in $(seq 100); do [[ -z "$(pids term-service)" ]] && break; sleep 0.1; done
[[ -z "$(pids term-service)" ]] || fail "term-service still running"
printf 'gone after %.1fs (state=%s)\n' "$(echo "$(date +%s.%N) - $T0" | bc)" "$(svc term-service state)"
step "sys-service process gone (no /ws subscribers)"
for _ in $(seq 100); do [[ -z "$(pids sys-service)" ]] && break; sleep 0.1; done
[[ -z "$(pids sys-service)" ]] || fail "sys-service still running"
echo "gone (state=$(svc sys-service state))"

echo "== registry"
curl -s -H "Cookie: $ROOT" "$URL/api/registry" | grep -o '"name":"[a-z]*"' | tr '\n' ' '; echo
