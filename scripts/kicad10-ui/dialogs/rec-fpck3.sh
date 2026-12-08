#!/bin/sh
# KiCad 10.0.8 Footprint Checker 對官方庫封裝的結果（14-D，接 rec-fpck2.sh）：驗證本專案的檢查在官方庫上報出的
# 型別不符（SMD 屬性＋通孔固定腳）、短路（疊在一起的不同編號焊盤）、courtyard 沒封閉／沒有 courtyard 是否與 KiCad 一致。
# 語料掛在 /corpus（~/kicad-corpus）。執行方式同 rec-fppad.sh（腳本換成 /t/rec-fpck3.sh）。
. /t/fpedit-lib.sh
K='Footprint Checker'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
ck() { n=$1; $M open "Footprint Editor" "Inspect/Footprint Checker" >/dev/null 2>&1 & sleep 1.5; waitdlg "$K"; D button "$K" "Run Checks"; sleep 8; D check "$K" All on; sleep 2; $M tree "$K" "/out/fpedit-$n-all-tree.txt" >/dev/null 2>&1; import -window root "/out/fpedit-$n-all.png"; D button "$K" Close || xdotool key Escape; sleep 1; }
# 庫檔的 version／generator 行拿掉後放進板子
lib() { grep -v '^	(version \|^	(generator' "/corpus/footprints/$1" > "/tmp/$2.fp"; }
lib Connector_Harwin.pretty/Harwin_Gecko_G125-MS10605M2P_2x03_P1.25mm_Vertical.kicad_mod harwin
lib Connector_JAE.pretty/JAE_MM70-314-310B1.kicad_mod jae
lib Battery.pretty/BatteryHolder_Keystone_1058_1x2032.kicad_mod keystone
lib Battery.pretty/Battery_CR1225.kicad_mod cr1225
run ck-harwin 'ck ck-harwin' /tmp/harwin.fp
run ck-jae 'ck ck-jae' /tmp/jae.fp
run ck-keystone 'ck ck-keystone' /tmp/keystone.fp
run ck-cr1225 'ck ck-cr1225' /tmp/cr1225.fp
echo finished >&2
