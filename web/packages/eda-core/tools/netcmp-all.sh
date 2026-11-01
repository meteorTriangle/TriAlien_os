#!/bin/bash
# 對 demos 內每個專案的根原理圖比對 kicad-cli 網表
N="node --experimental-transform-types --disable-warning=ExperimentalWarning --import ./register.mjs"
for pro in $(find ~/kicad-corpus/demos -name "*.kicad_pro" | grep -v " " | sort); do
  d=$(dirname $pro); b=$(basename $pro .kicad_pro)
  [ -f "$d/$b.kicad_sch" ] || continue
  $N netcmp.mjs "$d/$b.kicad_sch" /tmp/eda-core-netcmp 2>&1 | head -${LINES_PER:-4}
done
