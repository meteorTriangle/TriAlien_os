#!/usr/bin/env bash
# Phase 4 驗收：以實際二進位檔執行 登入 → 列表 → 上傳 → 下載（含 Range）→ 刪除，
# 並上傳 1 GiB 檔案觀察 Gateway 記憶體峰值（VmHWM）。
# 用法：scripts/smoke-fs.sh [bin 目錄，預設 bin]
set -euo pipefail

BIN=${1:-bin}
T=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$T"' EXIT
export WEBOS_DATA_DIR=$T/data WEBOS_GATEWAY_LISTEN=127.0.0.1:18081 WEBOS_LOG_LEVEL=warn
URL=http://127.0.0.1:18081
C=(-s -b "$T/cj" -c "$T/cj" -H 'X-Requested-With: webos')

echo 'password-root' | "$BIN/gateway" useradd -groups admin,users root
"$BIN/gateway" 2>"$T/gw.log" &
GW=$!
sleep 0.5
"$BIN/fs-service" 2>"$T/fs.log" &
for _ in $(seq 50); do curl -sf "$URL/healthz" >/dev/null && break; sleep 0.1; done

step() { printf '%-40s' "$1"; }
step "login";    curl "${C[@]}" -o /dev/null -w '%{http_code}\n' -d '{"username":"root","password":"password-root"}' "$URL/api/auth/login"
step "mkdir user:/docs"; curl "${C[@]}" -o /dev/null -w '%{http_code}\n' -d '{"path":"user:/docs"}' "$URL/api/fs/mkdir"
step "upload user:/docs/hello.txt"; printf 'hello world' | curl "${C[@]}" -o /dev/null -w '%{http_code}\n' --data-binary @- "$URL/api/fs/upload?path=user:/docs/hello.txt"
step "list user:/docs";   curl "${C[@]}" "$URL/api/fs/list?path=user:/docs"; echo
step "download";          curl "${C[@]}" "$URL/api/fs/download?path=user:/docs/hello.txt"; echo
step "download Range bytes=6-"; curl "${C[@]}" -r 6- -w ' (%{http_code})' "$URL/api/fs/download?path=user:/docs/hello.txt"; echo
step "traversal user:/../../etc/passwd"; curl "${C[@]}" -o /dev/null -w '%{http_code}\n' "$URL/api/fs/download?path=user:/../../etc/passwd"
step "delete";            curl "${C[@]}" -o /dev/null -w '%{http_code}\n' -d '{"path":"user:/docs/hello.txt"}' "$URL/api/fs/delete"
step "stat after delete"; curl "${C[@]}" -o /dev/null -w '%{http_code}\n' "$URL/api/fs/stat?path=user:/docs/hello.txt"
for _ in $(seq 50); do curl "${C[@]}" "$URL/api/registry" | grep -q '"fs"' && break; sleep 0.1; done
step "registry";          curl "${C[@]}" "$URL/api/registry"; echo

echo "gateway VmHWM before 1GiB upload: $(grep VmHWM /proc/$GW/status | awk '{print $2, $3}')"
truncate -s 1G "$T/big.bin"
step "upload 1GiB (chunked stream)"
curl "${C[@]}" -o /dev/null -w '%{http_code} %{time_total}s\n' -T "$T/big.bin" -X POST "$URL/api/fs/upload?path=user:/big.bin"
echo "gateway VmHWM after  1GiB upload: $(grep VmHWM /proc/$GW/status | awk '{print $2, $3}')"
step "stat big.bin";      curl "${C[@]}" "$URL/api/fs/stat?path=user:/big.bin"; echo
step "download 1GiB"
curl "${C[@]}" -o /dev/null -w '%{http_code} %{size_download} bytes\n' "$URL/api/fs/download?path=user:/big.bin"
echo "gateway VmHWM after  1GiB download: $(grep VmHWM /proc/$GW/status | awk '{print $2, $3}')"
step "socket perms"; stat -c '%A %n' "$T/data/run" "$T/data/run/"*.sock | tr '\n' ' '; echo
if grep -qi 'password-root' "$T"/*.log; then echo "FAIL: password in logs"; exit 1; fi
echo "logs contain no password: OK"
