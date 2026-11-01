#!/usr/bin/env bash
# Phase 21（圖形化 Git）核心後端驗收：以實際二進位檔（gateway、service-manager、git-service、job-service）經 REST 驗證
#   1. git-service（always）由 service-manager 啟動；
#   2. init → 上傳檔案 → stage → commit → branch → tag；以 /api/git/file?rev=v1 檢視標籤當時的檔案（不 checkout）；
#   3. status／graph（含 lane／edges）／commit／diff；
#   4. 本機 bare repo（<volume>:/path）：push（背景任務）、clone（背景任務）、fetch／pull、push 被拒（non-ff）；
#   5. 含惡意設定的 repo：409 unsafe_repo，標記檔不存在；quarantine 後可用，標記檔仍不存在。
# 用法：scripts/smoke-git.sh [bin 目錄，預設 bin]
set -euo pipefail
cd "$(dirname "$0")/.."

BIN=$(cd "${1:-bin}" && pwd)
T=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$T"' EXIT

export WEBOS_DATA_DIR=$T/data WEBOS_SOCKET_DIR=$T/run WEBOS_GATEWAY_LISTEN=127.0.0.1:18086 WEBOS_LOG_LEVEL=warn
export WEBOS_BIN_DIR=$BIN WEBOS_SERVICES_DIR=$T/services
URL=http://127.0.0.1:18086
C=(-s -b "$T/cj" -c "$T/cj" -H 'X-Requested-With: webos')
HOME_DIR=$T/data/home/alice
MARK=$T/PWNED

cp -r services "$T/services"
: >"$T/config.yaml"

pids() { ps -o pid=,args= --ppid "$MGR" 2>/dev/null | awk -v b="$BIN/$1" '$2==b {print $1}'; }
step() { printf '%-58s' "$1"; }
fail() { echo "FAIL: $*" >&2; echo "--- gateway log ---" >&2; tail -n 20 "$T/gw.log" >&2 || true; echo "--- manager log ---" >&2; tail -n 20 "$T/mgr.log" >&2 || true; exit 1; }
json() { node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));const v=($1);console.log(v===undefined?'':v)"; }
post() { curl "${C[@]}" -H 'Content-Type: application/json' -d "$2" "$URL/api/git/$1"; }
get() { curl "${C[@]}" "$URL/api/git/$1"; }
code() { curl "${C[@]}" -o /dev/null -w '%{http_code}' "$@"; }
wait_job() { # $1 id -> 最後的 job json
	for _ in $(seq 300); do
		J=$(curl "${C[@]}" "$URL/api/jobs/$1")
		case "$(echo "$J" | json d.state)" in succeeded | failed | canceled) echo "$J"; return ;; esac
		sleep 0.2
	done
	fail "job $1 timed out"
}
bg() { # $1 端點 $2 本文 -> 最後的 job json（任務必須先回 202 與 job_id）
	local R ID
	R=$(post "$1" "$2")
	ID=$(echo "$R" | json d.job_id)
	[[ -n "$ID" ]] || fail "$1 did not return a job_id: $R"
	wait_job "$ID"
}
upload() { curl "${C[@]}" -o /dev/null --data-binary "$2" "$URL/api/fs/upload?overwrite=1&path=$1"; }

echo 'password-alice' | "$BIN/gateway" useradd -config "$T/config.yaml" alice
"$BIN/gateway" -config "$T/config.yaml" 2>"$T/gw.log" &
"$BIN/service-manager" -config "$T/config.yaml" 2>"$T/mgr.log" &
MGR=$!
for _ in $(seq 100); do curl -sf "$URL/healthz" >/dev/null && break; sleep 0.1; done
curl "${C[@]}" -o /dev/null -d '{"username":"alice","password":"password-alice"}' "$URL/api/auth/login"

step "git-service (always) started by service-manager"
for _ in $(seq 100); do [[ -n "$(pids git-service)" && -n "$(pids job-service)" ]] && break; sleep 0.1; done
[[ -n "$(pids git-service)" ]] || fail "git-service not running"
echo "pid $(pids git-service)"

# --- init / commit / branch / tag ---
step "init"
[[ "$(post init '{"repo":"user:/proj","branch":"main"}' | json d.created)" == true ]] || fail init
echo ok
upload user:/proj/a.txt $'one\ntwo\n'
step "stage + commit (author from user id)"
post stage '{"repo":"user:/proj","paths":["a.txt"]}' >/dev/null
SHA1=$(post commit '{"repo":"user:/proj","message":"first commit"}' | json d.sha)
[[ ${#SHA1} == 40 ]] || fail "commit: $SHA1"
echo "${SHA1:0:10}"
upload user:/proj/a.txt $'one\ntwo\nthree\n'
upload user:/proj/b.txt $'bee\n'
post stage '{"repo":"user:/proj","paths":["a.txt","b.txt"]}' >/dev/null
post commit '{"repo":"user:/proj","message":"second commit"}' >/dev/null
step "branch + tag v1 (annotated, on the first commit)"
post branch/create '{"repo":"user:/proj","name":"feature"}' >/dev/null
post tag/create "{\"repo\":\"user:/proj\",\"name\":\"v1\",\"rev\":\"$SHA1\",\"message\":\"release one\"}" >/dev/null
[[ "$(get 'refs?repo=user:/proj' | json "d.tags[0].name+' annotated='+d.tags[0].annotated+' branches='+d.branches.length")" == "v1 annotated=true branches=2" ]] || fail refs
echo ok
step "view a.txt at tag v1 without checkout"
[[ "$(curl "${C[@]}" "$URL/api/git/file?repo=user:/proj&rev=v1&path=a.txt")" == $'one\ntwo' ]] || fail "file at v1"
[[ "$(curl "${C[@]}" "$URL/api/git/file?repo=user:/proj&rev=HEAD&path=a.txt")" == $'one\ntwo\nthree' ]] || fail "file at HEAD"
[[ "$(code "$URL/api/git/file?repo=user:/proj&rev=v1&path=b.txt")" == 404 ]] || fail "b.txt must not exist at v1"
echo "ok (working tree still has 3 lines)"
step "status / graph / diff"
[[ "$(get 'status?repo=user:/proj' | json 'd.branch+" "+d.files.length+" "+d.state')" == "main 0 null" ]] || fail status
G=$(get 'graph?repo=user:/proj&all=1')
[[ "$(echo "$G" | json 'd.rows.length+" "+d.total+" lane="+d.rows[0].lane+" edges="+d.rows[0].edges.length')" == "2 2 lane=0 edges=1" ]] || fail "graph: $G"
[[ "$(get 'diff?repo=user:/proj&mode=range&base=v1&rev=HEAD&path=a.txt' | json 'd.files[0].additions+" "+d.files[0].hunks[0].lines.filter(l=>l.t==="add")[0].text')" == "1 three" ]] || fail diff
echo ok

# --- 本機 bare repo：push / clone / fetch / pull（背景任務） ---
git init -q --bare -b main "$HOME_DIR/origin.git"
post remote/add '{"repo":"user:/proj","name":"origin","url":"user:/origin.git"}' >/dev/null
step "push (job) with set_upstream"
J=$(bg push '{"repo":"user:/proj","set_upstream":true,"tags":true}')
[[ "$(echo "$J" | json d.state)" == succeeded ]] || fail "push: $J"
echo "$J" | json "'pushed '+d.result.pushed.length+' ref(s)'"
step "clone the bare repo (job)"
J=$(bg clone '{"url":"user:/origin.git","dest":"user:/clone1"}')
[[ "$(echo "$J" | json d.state)" == succeeded && "$(echo "$J" | json d.result.repo)" == user:/clone1 ]] || fail "clone: $J"
[[ "$(curl "${C[@]}" "$URL/api/git/file?repo=user:/clone1&rev=HEAD&path=b.txt")" == bee ]] || fail "clone content"
echo "ok (head $(echo "$J" | json 'd.result.head.slice(0,10)'))"
step "clone onto an existing directory fails"
J=$(bg clone '{"url":"user:/origin.git","dest":"user:/clone1"}')
[[ "$(echo "$J" | json d.state)" == failed ]] || fail "$J"
echo "$J" | json d.error
step "commit in clone1, push, fetch+pull in proj"
upload user:/clone1/c.txt $'cee\n'
post stage '{"repo":"user:/clone1","paths":["c.txt"]}' >/dev/null
post commit '{"repo":"user:/clone1","message":"from clone1"}' >/dev/null
[[ "$(bg push '{"repo":"user:/clone1"}' | json d.state)" == succeeded ]] || fail "clone1 push"
J=$(bg fetch '{"repo":"user:/proj"}')
[[ "$(echo "$J" | json d.result.updated.length)" == 1 ]] || fail "fetch: $J"
J=$(bg pull '{"repo":"user:/proj","mode":"ff-only"}')
[[ "$(echo "$J" | json d.result.updated)" == true ]] || fail "pull: $J"
[[ "$(curl "${C[@]}" "$URL/api/git/file?repo=user:/proj&rev=HEAD&path=c.txt")" == cee ]] || fail "pulled content"
echo ok
step "push rejected when behind (non-fast-forward)"
upload user:/proj/d.txt $'dee\n'
post stage '{"repo":"user:/proj","paths":["d.txt"]}' >/dev/null
post commit '{"repo":"user:/proj","message":"proj diverges"}' >/dev/null
upload user:/clone1/e.txt $'eee\n'
post stage '{"repo":"user:/clone1","paths":["e.txt"]}' >/dev/null
post commit '{"repo":"user:/clone1","message":"clone1 first"}' >/dev/null
bg push '{"repo":"user:/clone1"}' >/dev/null
J=$(bg push '{"repo":"user:/proj"}')
[[ "$(echo "$J" | json d.state)" == failed && "$(echo "$J" | json d.error)" == *rejected* ]] || fail "expected rejection: $J"
echo "$J" | json d.error

# --- 安全：惡意設定 ---
step "hostile repo → 409 unsafe_repo, nothing executed"
mkdir -p "$HOME_DIR/hostile" && git init -q -b main "$HOME_DIR/hostile"
git -C "$HOME_DIR/hostile" config core.fsmonitor "touch $MARK"
git -C "$HOME_DIR/hostile" config alias.status "!touch $MARK"
R=$(curl "${C[@]}" -w '\n%{http_code}' "$URL/api/git/status?repo=user:/hostile")
[[ "$(echo "$R" | tail -n1)" == 409 && "$(echo "$R" | head -n1 | json d.error)" == unsafe_repo ]] || fail "status of hostile repo: $R"
[[ ! -e "$MARK" ]] || fail "CODE EXECUTED"
echo "$R" | head -n1 | json "d.detail.key+' ('+d.detail.file+')'"
step "quarantine makes it usable; still nothing executed"
Q=$(post quarantine '{"repo":"user:/hostile"}')
[[ "$(echo "$Q" | json d.removed.length)" -ge 2 ]] || fail "quarantine: $Q"
[[ "$(code "$URL/api/git/status?repo=user:/hostile")" == 200 ]] || fail "still unusable"
[[ ! -e "$MARK" ]] || fail "CODE EXECUTED"
echo "removed $(echo "$Q" | json d.removed.length) entries"
step "requests without X-Requested-With are rejected"
[[ "$(curl -s -b "$T/cj" -o /dev/null -w '%{http_code}' -d '{"repo":"user:/proj","paths":["a.txt"]}' "$URL/api/git/stage")" == 403 ]] || fail csrf
echo ok

echo
echo "all checks passed"
