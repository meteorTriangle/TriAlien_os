#!/usr/bin/env bash
# Phase 6 驗收：以實際二進位檔驗證
#   1. /ws 即時收到 sys-service 的系統數據；
#   2. /ws/term（admin）能執行指令、正確處理視窗大小調整；非 admin 被拒絕。
# WebSocket 客戶端使用 Node 內建 WebSocket（Node >= 22）。
# 用法：scripts/smoke-sys-term.sh [bin 目錄，預設 bin]
set -euo pipefail

BIN=${1:-bin}
T=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$T"' EXIT
export WEBOS_DATA_DIR=$T/data WEBOS_GATEWAY_LISTEN=127.0.0.1:18083 WEBOS_LOG_LEVEL=warn
URL=http://127.0.0.1:18083
cat >"$T/config.yaml" <<'EOF'
sys:
  interval: 1s
term:
  shell: /bin/bash
  idle_timeout: 15m
EOF

echo 'password-root' | "$BIN/gateway" useradd -groups admin,users root
echo 'password-alice' | "$BIN/gateway" useradd alice
"$BIN/gateway" 2>"$T/gw.log" &
sleep 0.5
for s in fs-service job-service sys-service; do "$BIN/$s" -config "$T/config.yaml" 2>"$T/$s.log" & done
WEBOS_LOG_LEVEL=info "$BIN/term-service" -config "$T/config.yaml" 2>"$T/term-service.log" &
for _ in $(seq 50); do curl -sf "$URL/healthz" >/dev/null && break; sleep 0.1; done

login() { # $1 user -> cookie string
	curl -s -c - -H 'X-Requested-With: webos' -d "{\"username\":\"$1\",\"password\":\"password-$1\"}" "$URL/api/auth/login" |
		awk '$6=="webos_session"{print $6"="$7}'
}
ROOT=$(login root)
ALICE=$(login alice)

cat >"$T/client.mjs" <<'EOF'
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
} else if (mode === 'deny') {
  const c = ws('/ws/term');
  c.onerror = () => {};
  c.onclose = (e) => { clearTimeout(timeout); console.log('non-admin /ws/term closed, code', e.code); };
  c.onopen = () => console.log('UNEXPECTED: opened');
}
EOF

echo "== /ws sys snapshots (interval 1s)"
node "$T/client.mjs" sys "$URL" "$ROOT"
echo "== /ws/term as admin"
node "$T/client.mjs" term "$URL" "$ROOT"
echo "== /ws/term as non-admin"
printf '%-40s' "HTTP status"; curl -s -o /dev/null -w '%{http_code}\n' -H "Cookie: $ALICE" "$URL/ws/term"
node "$T/client.mjs" deny "$URL" "$ALICE"
echo "== registry"
curl -s -H "Cookie: $ROOT" "$URL/api/registry" | grep -o '"name":"[a-z]*"' | tr '\n' ' '; echo
echo "== audit log (term-service)"
grep -o '"msg":"terminal [a-z]*"[^}]*' "$T/term-service.log" | sed 's/"time":"[^"]*",//' || true
