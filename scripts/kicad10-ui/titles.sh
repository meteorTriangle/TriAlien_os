#!/bin/sh
# 記錄 KiCad 10.0.8 在各狀態下的視窗標題（開發機專用，需要 Docker 與 KiCad 官方 demo 的 complex_hierarchy；輔助映像見 record.sh）。
# 輸出 web/packages/kicad-ui/kicad10/titles.tsv（狀態 TAB 標題），title.test.ts 以它驗證 WebOS 的標題格式（D12A-33）。
#   用法：scripts/kicad10-ui/titles.sh <complex_hierarchy 資料夾>
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
DEMO=$(cd "${1:?需要 complex_hierarchy demo 的資料夾}" && pwd)
OUT=$ROOT/web/packages/kicad-ui/kicad10
if ! docker image inspect webos-kicad-ui:10.0.8 >/dev/null 2>&1; then
  docker build ${DOCKER_BUILD_NETWORK:+--network "$DOCKER_BUILD_NETWORK"} -q -t webos-kicad-ui:10.0.8 "$ROOT/scripts/kicad10-ui" >/dev/null
fi
TMP=$(mktemp -d)
chmod 777 "$TMP"
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
  -v "$ROOT/scripts/kicad10-ui:/rec:ro" -v "$DEMO:/proj:ro" -v "$TMP:/out" --entrypoint sh webos-kicad-ui:10.0.8 /rec/titles-inside.sh /out/titles.tsv
cp "$TMP/titles.tsv" "$OUT/titles.tsv"
rm -rf "$TMP"
