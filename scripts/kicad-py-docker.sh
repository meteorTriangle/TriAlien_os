#!/usr/bin/env bash
# 開發與測試用：在 Docker 中以官方 KiCad 映像的 python3（內含 pcbnew 模組）執行腳本，目前工作目錄掛載為 /work。
# 只給對照測試用（例如 web/packages/pcb-core/edit.oracle.test.ts 設 WEBOS_TEST_KICAD_PY=本檔路徑）。
# 環境變數 KICAD_IMAGE 可覆寫映像（預設 kicad/kicad:10.0.8）。
set -euo pipefail
exec docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
	-u "$(id -u):$(id -g)" -e HOME=/work -v "$PWD":/work -w /work \
	"${KICAD_IMAGE:-kicad/kicad:10.0.8}" python3 "$@"
