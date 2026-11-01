#!/usr/bin/env bash
# Phase 3A + Phase 10 驗收：以實際二進位檔驗證
#   1. service-manager 依 services/*/service.yaml 啟動 always 服務；eda-service（on_demand）一開始沒有行程；
#   2. 前端 acquire（lease）→ eda-service 啟動；經 job-service 以 eda.export 任務呼叫 kicad-cli，
#      完成 Gerber／PDF／SVG／BOM／網表／DRC／ERC 全部匯出，結果寫回使用者目錄；
#   3. 任務結束、lease 釋放後，閒置逾時（此腳本縮短為 4 秒）eda-service 行程消失；
#   4. kill -9 常駐服務（fs-service）後被偵測並重新啟動。
# 需要 kicad-cli：預設使用 scripts/kicad-cli-docker.sh（Docker 映像 kicad/kicad:10.0.8），或以 KICAD_CLI 指定。
# 用法：scripts/smoke-eda.sh [bin 目錄，預設 bin]
set -euo pipefail
cd "$(dirname "$0")/.."

BIN=$(cd "${1:-bin}" && pwd)
T=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$T"' EXIT
KICAD=${KICAD_CLI:-$PWD/scripts/kicad-cli-docker.sh}
SAMPLE=internal/eda/testdata/sample

export WEBOS_DATA_DIR=$T/data WEBOS_SOCKET_DIR=$T/run WEBOS_GATEWAY_LISTEN=127.0.0.1:18084 WEBOS_LOG_LEVEL=warn
export WEBOS_BIN_DIR=$BIN WEBOS_SERVICES_DIR=$T/services
URL=http://127.0.0.1:18084
C=(-s -b "$T/cj" -c "$T/cj" -H 'X-Requested-With: webos')

cp -r services "$T/services"
sed -i 's/^idle_timeout: .*/idle_timeout: 4s/' "$T/services/eda-service/service.yaml"
cat >"$T/config.yaml" <<EOF
eda:
  kicad_cli: ["$KICAD"]
EOF

# 只看 service-manager 的子行程（開發機上可能另有正式部署的同名行程，不能誤判或誤殺）。
pids() { ps -o pid=,args= --ppid "$MGR" 2>/dev/null | awk -v b="$BIN/$1" '$2==b {print $1}'; }
step() { printf '%-52s' "$1"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
json() { node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));const v=($1);console.log(v===undefined?'':v)"; }

echo 'password-alice' | "$BIN/gateway" useradd -config "$T/config.yaml" alice
"$BIN/gateway" -config "$T/config.yaml" 2>"$T/gw.log" &
"$BIN/service-manager" -config "$T/config.yaml" 2>"$T/mgr.log" &
MGR=$!
for _ in $(seq 100); do curl -sf "$URL/healthz" >/dev/null && break; sleep 0.1; done
curl "${C[@]}" -o /dev/null -d '{"username":"alice","password":"password-alice"}' "$URL/api/auth/login"

step "always services started by service-manager"
for _ in $(seq 100); do [[ -n "$(pids fs-service)" && -n "$(pids job-service)" ]] && break; sleep 0.1; done
[[ -n "$(pids fs-service)" && -n "$(pids job-service)" ]] || fail "fs-service/job-service not running"
echo ok
step "eda-service has no process before first use"
[[ -z "$(pids eda-service)" ]] || fail "eda-service should not be running"
echo ok
step "state is stopped"
S=$(curl "${C[@]}" "$URL/api/services" | json "d.services.find(s=>s.id==='eda-service').state")
[[ "$S" == stopped ]] || fail "state=$S"
echo "$S"

# --- 上傳範例專案 ---
curl "${C[@]}" -o /dev/null -d '{"path":"user:/sample"}' "$URL/api/fs/mkdir"
for f in sample.kicad_pro sample.kicad_sch sample.kicad_pcb; do
	curl "${C[@]}" -o /dev/null --data-binary @"$SAMPLE/$f" "$URL/api/fs/upload?path=user:/sample/$f"
done

# --- App 開啟：acquire lease → 啟動 eda-service ---
step "acquire lease (starts eda-service)"
START=$(date +%s.%N)
R=$(curl "${C[@]}" -d '{"lease_id":"smoke-1","ttl_seconds":60}' "$URL/api/services/eda-service/acquire")
ELAPSED=$(echo "$(date +%s.%N) - $START" | bc)
[[ "$(echo "$R" | json d.state)" == ready ]] || fail "acquire: $R"
EDA_PID=$(pids eda-service)
[[ -n "$EDA_PID" ]] || fail "eda-service not running after acquire"
printf 'ready in %.2fs (manager reports %s ms), pid %s\n' "$ELAPSED" "$(echo "$R" | json 'd.last_start_ms')" "$EDA_PID"

step "kicad-cli available"
curl "${C[@]}" "$URL/api/eda/info" | json "d.kicad_cli_available+' ('+d.kicad_cli_version+')'"

# --- 匯出：所有種類 ---
submit() { # $1 input $2 kind -> job id
	curl "${C[@]}" -d "{\"type\":\"eda.export\",\"params\":{\"input\":\"$1\",\"kind\":\"$2\"}}" "$URL/api/jobs" | json d.id
}
wait_job() { # $1 id -> prints final job json
	for _ in $(seq 600); do
		J=$(curl "${C[@]}" "$URL/api/jobs/$1")
		case "$(echo "$J" | json d.state)" in succeeded | failed | canceled) echo "$J"; return ;; esac
		sleep 0.5
	done
	fail "job $1 timed out"
}
for spec in "user:/sample/sample.kicad_sch:all" "user:/sample/sample.kicad_pcb:all"; do
	IN=${spec%:*}; KIND=${spec##*:}
	step "export $KIND ${IN##*/}"
	J=$(wait_job "$(submit "$IN" "$KIND")")
	[[ "$(echo "$J" | json d.state)" == succeeded ]] || fail "$J"
	echo "$J" | json "d.result.outputs.length+' files, violations='+d.result.violations"
done
step "outputs are real files in the user directory"
LIST=$(curl "${C[@]}" "$URL/api/fs/list?path=user:/sample/sample-export")
for n in sample-bom.csv sample-erc.json sample-sch.pdf sample-sch.svg sample.net sample-drc.json sample-pcb.pdf sample-pcb.svg sample-gerber.zip sample-gerber; do
	echo "$LIST" | grep -q "\"$n\"" || fail "missing $n in $LIST"
done
echo ok
step "downloaded PDF starts with %PDF"
[[ "$(curl "${C[@]}" "$URL/api/fs/download?path=user:/sample/sample-export/sample-pcb.pdf" | head -c 4)" == "%PDF" ]] || fail "not a PDF"
echo ok

step "export of a path outside the volume is rejected"
J=$(wait_job "$(submit 'user:/../../etc/passwd.kicad_pcb' pdf)")
[[ "$(echo "$J" | json d.state)" == failed ]] || fail "$J"
echo ok

# --- 關閉 App：release → 閒置 4s 後行程消失 ---
step "release lease; eda-service stops after idle_timeout"
curl "${C[@]}" -o /dev/null -d '{"lease_id":"smoke-1"}' "$URL/api/services/eda-service/release"
for _ in $(seq 120); do [[ -z "$(pids eda-service)" ]] && break; sleep 0.1; done
[[ -z "$(pids eda-service)" ]] || fail "eda-service still running after idle timeout"
S=$(curl "${C[@]}" "$URL/api/services" | json "d.services.find(s=>s.id==='eda-service').state")
echo "gone (state=$S)"

# --- kill -9 → 偵測並重啟 ---
step "kill -9 fs-service is detected and restarted"
OLD=$(pids fs-service)
kill -9 "$OLD"
for _ in $(seq 150); do NEW=$(pids fs-service); [[ -n "$NEW" && "$NEW" != "$OLD" ]] && break; sleep 0.1; done
[[ -n "${NEW:-}" && "$NEW" != "$OLD" ]] || fail "fs-service not restarted"
echo "pid $OLD -> $NEW"

echo
echo "all checks passed"
