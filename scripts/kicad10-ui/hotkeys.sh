#!/bin/sh
# 由 KiCad 10.0.8 本身寫出 user.hotkeys（開發機專用，需要 Docker；輔助映像見 record.sh）：
#   default.hotkeys：全新設定（全部預設鍵，D12A-1）
#   custom.hotkeys：事先放入 custom-seed.hotkeys 的自訂值後再寫出（PARITY §3.4 的往返測試，D12A-28）
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=$ROOT/web/packages/kicad-ui/kicad10
if ! docker image inspect webos-kicad-ui:10.0.8 >/dev/null 2>&1; then
  docker build ${DOCKER_BUILD_NETWORK:+--network "$DOCKER_BUILD_NETWORK"} -q -t webos-kicad-ui:10.0.8 "$ROOT/scripts/kicad10-ui" >/dev/null
fi
TMP=$(mktemp -d)
chmod 777 "$TMP"
run() {
  docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
    -v "$ROOT/scripts/kicad10-ui:/rec:ro" -v "$TMP:/out" --entrypoint sh webos-kicad-ui:10.0.8 /rec/hotkeys-inside.sh "$1" "/out/$2"
}
run "" default.hotkeys
run /rec/custom-seed.hotkeys custom.hotkeys
cp "$TMP/default.hotkeys" "$TMP/custom.hotkeys" "$OUT"/
rm -rf "$TMP"
