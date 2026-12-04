#!/usr/bin/env bash
# 建置並安裝為 systemd 使用者服務（開機自動啟動，不需 root，以目前使用者執行）。
# 用法：scripts/install-service.sh [--uninstall]
set -euo pipefail
cd "$(dirname "$0")/.."

# fs／job／sys／term／eda 等服務由 service-manager 依 services/*/service.yaml 啟停，不再各自一個 unit。
# webos-kicad-libs 是一次性的：下載 KiCad 官方函式庫（已是指定版本時立即結束）。
UNITS=(webos-gateway webos-manager webos-kicad-libs)
LEGACY_UNITS=(webos-fs webos-job webos-sys webos-term)
DEST=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user

if [[ "${1:-}" == "--uninstall" ]]; then
	for u in "${UNITS[@]}" "${LEGACY_UNITS[@]}"; do systemctl --user disable --now "$u.service" 2>/dev/null || true; rm -f "$DEST/$u.service"; done
	systemctl --user daemon-reload
	echo "已移除。"
	exit 0
fi

if [[ "$PWD" != "$HOME/TriAlien_os" ]]; then
	echo "unit 檔假設專案位於 \$HOME/TriAlien_os（目前：$PWD）；請調整 deploy/systemd/*.service 的路徑。" >&2
	exit 1
fi

make build
if [[ ! -d web/node_modules ]]; then (cd web && npm ci); fi
(cd web && npm run build)

# 驗證 manifest（失敗就不安裝）。
bin/service-manager validate

# 舊版每個服務一個 unit：先移除，避免與 service-manager 搶同一個 socket。
for u in "${LEGACY_UNITS[@]}"; do systemctl --user disable --now "$u.service" 2>/dev/null || true; rm -f "$DEST/$u.service"; done

mkdir -p "$DEST"
for u in "${UNITS[@]}"; do install -m 0644 "deploy/systemd/$u.service" "$DEST/$u.service"; done
systemctl --user daemon-reload
systemctl --user enable --now "${UNITS[@]/%/.service}"

# 讓服務在登出、重新開機後仍會啟動。
if [[ "$(loginctl show-user "$USER" -p Linger --value)" != "yes" ]]; then
	loginctl enable-linger "$USER" || echo "無法啟用 linger，請執行：sudo loginctl enable-linger $USER" >&2
fi
systemctl --user --no-pager status "${UNITS[@]/%/.service}" | grep -E '^(●|\s+Active:)'
