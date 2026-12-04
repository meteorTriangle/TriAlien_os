#!/bin/sh
# 記錄 KiCad 10.0.8 的實際選單樹到 web/packages/kicad-ui/kicad10/（開發機專用，需要 Docker）。
# 第一次會建置本機輔助映像 webos-kicad-ui:10.0.8（基於官方 kicad/kicad:10.0.8，加裝 Xvfb 與 AT-SPI）。
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=$ROOT/web/packages/kicad-ui/kicad10
mkdir -p "$OUT"
docker build ${DOCKER_BUILD_NETWORK:+--network "$DOCKER_BUILD_NETWORK"} -q -t webos-kicad-ui:10.0.8 "$ROOT/scripts/kicad10-ui" >/dev/null
TMP=$(mktemp -d)
chmod 777 "$TMP"
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
  -v "$ROOT/scripts/kicad10-ui:/rec:ro" -v "$TMP:/out" --entrypoint sh webos-kicad-ui:10.0.8 /rec/inside.sh /out
cp "$TMP"/*.md "$OUT"/
rm -rf "$TMP"
ls -1 "$OUT"
