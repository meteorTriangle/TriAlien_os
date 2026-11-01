#!/usr/bin/env bash
# 開發用的 kicad-cli 包裝：在 Docker 中執行官方 KiCad 映像（目前工作目錄掛載為 /work）。
# eda-service 只傳相對於工作目錄的路徑，所以不需要路徑轉換。
# 設定方式（config.yaml 或環境變數皆可用 YAML）：
#   eda:
#     kicad_cli: ["/絕對路徑/scripts/kicad-cli-docker.sh"]
# 環境變數 KICAD_IMAGE 可覆寫映像（預設 kicad/kicad:10.0.8）。
set -euo pipefail
exec docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
	-u "$(id -u):$(id -g)" -e HOME=/work -v "$PWD":/work -w /work \
	"${KICAD_IMAGE:-kicad/kicad:10.0.8}" kicad-cli "$@"
