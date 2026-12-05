#!/bin/sh
# 從 KiCad 10.0.8 的「偏好設定 → Hotkeys」讀出全部動作的顯示名稱、說明與區段，寫到
# web/packages/kicad-ui/kicad10/actions.tsv、hotkeys-readonly.tsv、hotkeys-context.md（清單的右鍵選單）（開發機專用，需要 Docker；輔助映像見 record.sh；D12A-35）。
# 做法：先給每個動作一組獨特的（快捷鍵、替代鍵）寫進 user.hotkeys，開啟清單後以按鍵反查每一列是哪個動作。
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=$ROOT/web/packages/kicad-ui/kicad10
if ! docker image inspect webos-kicad-ui:10.0.8 >/dev/null 2>&1; then
  docker build ${DOCKER_BUILD_NETWORK:+--network "$DOCKER_BUILD_NETWORK"} -q -t webos-kicad-ui:10.0.8 "$ROOT/scripts/kicad10-ui" >/dev/null
fi
TMP=$(mktemp -d)
chmod 777 "$TMP"
python3 "$ROOT/scripts/kicad10-ui/actions-map.py" seed "$OUT/default.hotkeys" "$TMP/seed.hotkeys"
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
  -v "$ROOT/scripts/kicad10-ui:/rec:ro" -v "$TMP:/out" --entrypoint sh webos-kicad-ui:10.0.8 /rec/actions-inside.sh /out/seed.hotkeys /out/list.tsv
python3 "$ROOT/scripts/kicad10-ui/actions-map.py" map "$OUT/default.hotkeys" "$TMP/seed.hotkeys" "$TMP/list.tsv" "$OUT/actions.tsv" "$OUT/hotkeys-readonly.tsv"
# menus.py popup 的檔頭是給右鍵選單記錄用的，換成這份檔案的說明
sed -e '1s/.*/# 快捷鍵清單的右鍵選單/' -e '3s/.*/> 由 `scripts\/kicad10-ui\/actions.sh` 從 KiCad 10.0.8 的「偏好設定 → Hotkeys」以 AT-SPI 產生，請勿手動編輯：在清單的指令列上按右鍵時的選單。/' "$TMP\/hotkeys-context.md" >"$OUT\/hotkeys-context.md"
rm -rf "$TMP"
