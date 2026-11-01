#!/usr/bin/env bash
# 浸泡（soak）測試：對執行中的 Compose 部署持續施加輕量負載，定期記錄各容器的匿名記憶體（cgroup memory.stat 的 anon，
# 不含可回收的檔案快取）與行程數，結束時以線性迴歸估計每小時的增長量，用來判斷是否有記憶體洩漏。
#
# 用法：scripts/soak.sh -u <帳號> [-d 秒數=600] [-i 取樣間隔秒=15] [-l URL=http://127.0.0.1:3056] [-p compose 專案名]
#   密碼取自環境變數 WEBOS_SOAK_PASSWORD。請對測試用堆疊執行（它會上傳／刪除暫存檔、送出 eda.export 任務）。
#   RPi4 的 24 小時驗收：scripts/soak.sh -u <帳號> -d 86400 -i 60
# 輸出：每次取樣一行 CSV 到 stdout（時間, gateway_anon_MiB, manager_anon_MiB, 行程數, 請求數），最後是趨勢摘要。
set -euo pipefail
cd "$(dirname "$0")/.."

DUR=600 INT=15 URL=http://127.0.0.1:3056 USER_NAME="" PROJECT=""
while getopts "u:d:i:l:p:" o; do
	case $o in
	u) USER_NAME=$OPTARG ;; d) DUR=$OPTARG ;; i) INT=$OPTARG ;; l) URL=$OPTARG ;; p) PROJECT=$OPTARG ;;
	*) sed -n '2,10p' "$0"; exit 2 ;;
	esac
done
[[ -n "$USER_NAME" && -n "${WEBOS_SOAK_PASSWORD:-}" ]] || { echo "需要 -u 帳號 與環境變數 WEBOS_SOAK_PASSWORD" >&2; exit 2; }
DC=(docker compose)
[[ -n "$PROJECT" ]] && DC=(docker compose -p "$PROJECT")

T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
C=(-s -b "$T/cj" -c "$T/cj" -H 'X-Requested-With: webos')
curl "${C[@]}" -o /dev/null -w '' -d "{\"username\":\"$USER_NAME\",\"password\":\"$WEBOS_SOAK_PASSWORD\"}" "$URL/api/auth/login"
SAMPLE=internal/eda/testdata/sample
curl "${C[@]}" -o /dev/null -d '{"path":"user:/soak"}' "$URL/api/fs/mkdir" || true
for f in sample.kicad_pro sample.kicad_sch sample.kicad_pcb; do
	curl "${C[@]}" -o /dev/null --data-binary @"$SAMPLE/$f" "$URL/api/fs/upload?path=user:/soak/$f"
done
head -c 262144 /dev/urandom >"$T/blob"

anon_mib() { "${DC[@]}" exec -T "$1" sh -c 'grep "^anon " /sys/fs/cgroup/memory.stat' | awk '{printf "%.1f", $2/1048576}'; }
nproc_in() { "${DC[@]}" exec -T "$1" sh -c 'ls /proc | grep -c "^[0-9]"'; }

REQ=0
cycle() {
	curl "${C[@]}" -o /dev/null "$URL/api/fs/list?path=user:/soak"
	curl "${C[@]}" -o /dev/null "$URL/api/services"
	curl "${C[@]}" -o /dev/null --data-binary @"$T/blob" "$URL/api/fs/upload?path=user:/soak/blob.bin"
	curl "${C[@]}" -o /dev/null "$URL/api/fs/files/user/soak/blob.bin"
	curl "${C[@]}" -o /dev/null -d '{"path":"user:/soak/blob.bin"}' "$URL/api/fs/delete"
	REQ=$((REQ + 5))
	if ((CYCLES % 10 == 0)); then
		curl "${C[@]}" -o /dev/null -d '{"type":"eda.export","params":{"input":"user:/soak/sample.kicad_sch","kind":"svg"}}' "$URL/api/jobs"
		REQ=$((REQ + 1))
	fi
}

echo "elapsed_s,gateway_anon_mib,manager_anon_mib,processes,requests"
START=$(date +%s)
CYCLES=0
while :; do
	NOW=$(($(date +%s) - START))
	echo "$NOW,$(anon_mib gateway),$(anon_mib manager),$(nproc_in manager),$REQ" | tee -a "$T/samples.csv"
	((NOW >= DUR)) && break
	END=$((NOW + INT))
	while (($(date +%s) - START < END)); do cycle; CYCLES=$((CYCLES + 1)); sleep 1; done
done

# 趨勢：前 20% 取樣視為暖機，其餘做線性迴歸（MiB／小時）。
awk -F, '
{ n++; t[n]=$1; g[n]=$2; m[n]=$3 }
END {
	s = int(n*0.2)+1; k = 0
	for (i = s; i <= n; i++) { k++; x=t[i]/3600; sx+=x; sxx+=x*x; sg+=g[i]; sxg+=x*g[i]; sm+=m[i]; sxm+=x*m[i] }
	d = k*sxx - sx*sx
	printf "\n取樣 %d 點（用於趨勢 %d 點）。暖機後增長：gateway %+.2f MiB/h，manager %+.2f MiB/h\n", n, k, (d? (k*sxg-sx*sg)/d : 0), (d? (k*sxm-sx*sm)/d : 0)
	printf "（Go 的 GC 會讓 gateway 的用量呈鋸齒；取樣少於數小時時迴歸斜率沒有意義，請看起訖與平台期。）\n"
	printf "起訖：gateway %.1f → %.1f MiB；manager %.1f → %.1f MiB\n", g[1], g[n], m[1], m[n]
}' "$T/samples.csv"
