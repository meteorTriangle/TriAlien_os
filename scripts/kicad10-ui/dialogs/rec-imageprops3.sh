#!/bin/sh
# Image Properties 補錄：PNG 有 pHYs（解析度）時 KiCad 的 PPI 與寬高（D12A-68）。以 -density 600 產生 30×20 的 PNG，
# 換進 image.kicad_sch 的 data，開啟、選取、按 E，讀對話框（/out/imgppi-dlg.txt）並截圖（/out/imgppi.png，含屬性面板的 Width／Height）。
. /t/common.sh
convert -size 30x20 -units PixelsPerInch -density 600 xc:red /tmp/img600.png
python3 - <<'PY'
import base64,re
d=base64.b64encode(open('/tmp/img600.png','rb').read()).decode()
t=open('/d/image.kicad_sch').read()
chunks='\n'.join('\t\t\t"%s"'%d[i:i+76] for i in range(0,len(d),76))
t=re.sub(r'\(data[\s\S]*?\n\t\t\)', '(data\n'+chunks+'\n\t\t)', t, count=1)
import os
os.makedirs('/tmp/ctxdemo/imgp',exist_ok=True)
open('/tmp/ctxdemo/imgp/imgp.kicad_sch','w').write(t)
open('/tmp/ctxdemo/imgp/imgp.kicad_pro','w').write('{}')
PY
open_sch imgp; select_all
import -window root /out/imgppi-panel.png
xdotool key e; sleep 2
grab_dialog imgppi
cp /out/imgppi.txt /out/imgppi-dlg.txt
