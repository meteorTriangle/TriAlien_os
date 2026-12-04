#!/usr/bin/env bash
# 一鍵安裝（Docker Compose）：產生 .env、建置映像、啟動 gateway + service-manager、建立第一位管理員。
# 可重複執行（已存在的 .env 與資料不會被覆寫）。
#
# 用法：scripts/install.sh [選項]
#   --kicad               使用內含 kicad-cli 的映像（EDA 匯出／DRC／ERC 需要；映像約 3.5 GB）
#   --kicad-libs PARTS    部署時下載的 KiCad 官方函式庫：symbols,footprints（預設）、all（另含數 GB 的 3D 模型）或 none
#   --lan                 對區網開放（綁定 0.0.0.0；預設只綁 127.0.0.1，適合放在反向代理後面）
#   --port N              對外埠（預設 3056）
#   --https DOMAIN        同時啟動內建的 Caddy，為 DOMAIN 自動取得 HTTPS 憑證（需要 80／443 可從公網連入）
#   --email ADDR          Let's Encrypt 通知信箱（搭配 --https）
#   --host-build-network  建置時使用主機網路（建置容器解析不了 DNS 時使用）
#   --admin NAME          建立管理員帳號；密碼取自環境變數 WEBOS_ADMIN_PASSWORD，未設定則互動式詢問
#   --no-start            只建置，不啟動
#   --uninstall           停止並移除容器（資料目錄與 .env 保留）
set -euo pipefail
cd "$(dirname "$0")/.."

KICAD=0 KICAD_LIBS="-" LAN=0 PORT="" DOMAIN="" EMAIL="" HOSTNET=0 ADMIN="" START=1 UNINSTALL=0
while [[ $# -gt 0 ]]; do
	case "$1" in
	--kicad) KICAD=1 ;;
	--kicad-libs) KICAD_LIBS=${2?--kicad-libs 需要 symbols,footprints、all 或 none}; shift ;;
	--lan) LAN=1 ;;
	--port) PORT=${2:?--port 需要數字}; shift ;;
	--https) DOMAIN=${2:?--https 需要網域}; shift ;;
	--email) EMAIL=${2:?--email 需要位址}; shift ;;
	--host-build-network) HOSTNET=1 ;;
	--admin) ADMIN=${2:?--admin 需要帳號}; shift ;;
	--no-start) START=0 ;;
	--uninstall) UNINSTALL=1 ;;
	-h | --help) sed -n '2,18p' "$0"; exit 0 ;;
	*) echo "未知選項：$1" >&2; exit 2 ;;
	esac
	shift
done

need() { command -v "$1" >/dev/null || { echo "找不到 $1：$2" >&2; exit 1; }; }
need docker "請先安裝 Docker Engine（https://docs.docker.com/engine/install/）"
docker compose version >/dev/null 2>&1 || { echo "需要 Docker Compose v2（docker compose 外掛）" >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "無法連到 Docker daemon；目前使用者需在 docker 群組，或以 sudo 執行" >&2; exit 1; }

PROFILE=()
[[ -n "$DOMAIN" ]] && PROFILE=(--profile https)

if ((UNINSTALL)); then
	docker compose --profile https down
	echo "已停止並移除容器。資料目錄與 .env 保留；要連同資料刪除請手動移除。"
	exit 0
fi

setenv() { # $1 鍵 $2 值：更新或附加到 .env
	if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >>.env; fi
}

if [[ ! -f .env ]]; then
	cp .env.example .env
	setenv WEBOS_UID "$(id -u)"
	setenv WEBOS_GID "$(id -g)"
	echo "已建立 .env"
fi
((KICAD)) && setenv WEBOS_RUNTIME_BASE kicad/kicad:10.0.8
[[ "$KICAD_LIBS" != "-" ]] && setenv WEBOS_KICAD_LIBS "$KICAD_LIBS"
((LAN)) && setenv WEBOS_BIND 0.0.0.0
[[ -n "$PORT" ]] && setenv WEBOS_PORT "$PORT"
((HOSTNET)) && setenv WEBOS_BUILD_NETWORK host
if [[ -n "$DOMAIN" ]]; then
	setenv WEBOS_DOMAIN "$DOMAIN"
	[[ -n "$EMAIL" ]] && setenv WEBOS_ACME_EMAIL "$EMAIL"
	# Caddy 是唯一對外的入口：Gateway 只綁本機，並只信任 Caddy 的固定位址（compose.yaml 的 172.30.0.10）。
	setenv WEBOS_BIND 127.0.0.1
	setenv WEBOS_GATEWAY_TRUST_PROXY true
	setenv WEBOS_GATEWAY_TRUST_PROXY_CIDRS 172.30.0.10
	setenv WEBOS_COOKIE_SECURE true
fi

DATA=$(grep '^WEBOS_DATA_DIR=' .env | cut -d= -f2- || true)
DATA=${DATA:-./data}
mkdir -p "$DATA"
OWNER_UID=$(grep '^WEBOS_UID=' .env | cut -d= -f2- || true)
if [[ "$(stat -c %u "$DATA")" != "${OWNER_UID:-1000}" ]]; then
	echo "警告：$DATA 的擁有者不是 WEBOS_UID=${OWNER_UID:-1000}，容器內的服務將無法寫入。請 chown 或調整 .env。" >&2
fi

echo "建置映像…"
docker compose "${PROFILE[@]}" build
((START)) || { echo "已建置；執行 docker compose up -d 啟動。"; exit 0; }
docker compose "${PROFILE[@]}" up -d

echo -n "等待 Gateway 就緒"
for _ in $(seq 60); do
	[[ "$(docker compose ps --format '{{.Health}}' gateway)" == healthy ]] && break
	echo -n .; sleep 2
done
echo
[[ "$(docker compose ps --format '{{.Health}}' gateway)" == healthy ]] || { echo "Gateway 未就緒，請看 docker compose logs gateway" >&2; exit 1; }

HAS_USERS=$(docker compose logs --no-log-prefix gateway 2>/dev/null | grep -c 'no users exist' || true)
if [[ -n "$ADMIN" ]]; then
	PW=${WEBOS_ADMIN_PASSWORD:-}
	if [[ -z "$PW" ]]; then
		read -r -s -p "管理員 $ADMIN 的密碼：" PW; echo
	fi
	printf '%s\n' "$PW" | docker compose exec -T gateway /app/bin/gateway useradd -groups admin,users "$ADMIN"
elif ((HAS_USERS)); then
	echo "尚無任何帳號。建立管理員："
	echo "  scripts/install.sh --admin <帳號>      或      docker compose exec gateway /app/bin/gateway useradd -groups admin,users <帳號>"
fi

case "$(grep '^WEBOS_KICAD_LIBS=' .env | cut -d= -f2- || true)" in
none | off | false | 0) ;;
*) echo "KiCad 官方函式庫在背景下載（第一次約需一分鐘）：docker compose logs -f kicad-libs" ;;
esac

PORT_NOW=$(grep '^WEBOS_PORT=' .env | cut -d= -f2- || true)
if [[ -n "$DOMAIN" ]]; then echo "完成：https://$DOMAIN"; else echo "完成：http://127.0.0.1:${PORT_NOW:-3056}（區網請加 --lan）"; fi
