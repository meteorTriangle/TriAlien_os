#!/bin/sh
# KiCad 10.0.8 Pad Properties 對話框的行為（D14-10，14-D）：每個實驗在 PCB 編輯器放 rec-fpedit 的測試封裝，Ctrl+E 開封裝編輯器，
# 雙擊焊盤開 Pad Properties，用 dlgdo.py 依標籤改欄位後按 OK，存回電路板；存下的封裝寫到 /out/fpedit-<實驗>.txt。
# 執行方式同 rec-fpedit.sh（腳本換成 /t/rec-fppad.sh）；ONLY＝空白分隔的實驗名稱。
. /t/fpedit-lib.sh
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_rect (start -5 3) (end 0 5) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_circle (center 0 0) (end 1.5 0) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
 )
FP
P='Pad Properties'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
# 開焊盤 1（SMD）／焊盤 2（通孔）的對話框
# 對話框會記住上次的分頁，所以開啟後先切到 General
pad1() { dclick -4 0; waitdlg "$P" && D tab "$P" General; }
pad2() { dclick 4 2; waitdlg "$P" && D tab "$P" General; }
# AT-SPI 讀不到選項的下拉（Copper layers、Fabrication property）：點開後用鍵盤選第 n 個（Down n 次）
ckey() { D ctext "$P" "$1" "" 2>/dev/null; python3 - "$1" "$2" <<'PY'
import subprocess, sys, time
sys.path.insert(0, '/rec'); sys.path.insert(0, '/t')
import menus, pyatspi
f = menus.find_frame('Pad Properties')
def walk(n, d=0):
    for i in range(n.childCount):
        c = n.getChildAtIndex(i)
        if c is None: continue
        if c.getRoleName() == 'combo box' and (c.name or '') == sys.argv[1] and c.getState().contains(pyatspi.STATE_SHOWING):
            return c
        r = walk(c, d + 1)
        if r: return r
c = walk(f)
e = c.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
subprocess.run(['xdotool', 'mousemove', str(e.x + e.width // 2), str(e.y + e.height // 2), 'click', '1']); time.sleep(1)
for _ in range(int(sys.argv[2])): subprocess.run(['xdotool', 'key', 'Down']); time.sleep(0.2)
subprocess.run(['xdotool', 'key', 'Return']); time.sleep(0.8)
PY
}
ok() { D button "$P" OK; sleep 1.5; }

# ── General：編號、位置、尺寸、角度 ──
run pad-num 'pad1; D text "$P" "Pad number:" A1; ok'
run pad-pos 'pad1; D text "$P" "Position X:" -3.5; D text "$P" "Y:" 0.25; ok'
run pad-size 'pad1; D text "$P" "Pad size X:" 2.5; D text "$P" "Y:#2" 1; ok'
run pad-angle 'pad1; D ctext "$P" 0 45; ok'
# ── 形狀 ──
run pad-sh-circle 'pad1; D combo "$P" Rectangular Circular; ok'
run pad-sh-oval 'pad1; D combo "$P" Rectangular Oval; ok'
run pad-sh-rr 'pad1; D combo "$P" Rectangular "Rounded rectangle"; ok'
run pad-sh-rr30 'pad1; D combo "$P" Rectangular "Rounded rectangle"; D text "$P" "Corner size:" 30; ok'
run pad-sh-rrmm 'pad1; D combo "$P" Rectangular "Rounded rectangle"; D text "$P" "Corner radius:" 0.2; ok'
run pad-sh-ch 'pad1; D combo "$P" Rectangular "Chamfered rectangle"; ok'
run pad-sh-chr 'pad1; D combo "$P" Rectangular "Chamfered with other corners rounded"; ok'
run pad-sh-trap 'pad1; D combo "$P" Rectangular Trapezoidal; ok'
run pad-sh-cc 'pad1; D combo "$P" Rectangular "Custom (circular base)"; ok'
run pad-sh-cr 'pad1; D combo "$P" Rectangular "Custom (rectangular base)"; ok'
# ── 類型 ──
run pad-ty-pth 'pad1; D combo "$P" SMD Through-hole; ok'
run pad-ty-npth 'pad1; D combo "$P" SMD "NPTH, Mechanical"; ok'
run pad-ty-conn 'pad1; D combo "$P" SMD "Edge Connector"; ok'
run pad-ty-ap 'pad1; D combo "$P" SMD "SMD Aperture"; ok'
run pad-ty-smd 'pad2; D combo "$P" Through-hole SMD; ok'
# ── 層 ──
run pad-lay 'pad1; D check "$P" F.Paste off; D check "$P" F.Silkscreen on; D check "$P" User.Eco1 on; ok'
run pad-cu-b 'pad1; ckey F.Cu 1; ok'
run pad-fab1 'pad1; ckey None 1; ok'
run pad-fab2 'pad1; ckey None 2; ok'
# ── 鑽孔（焊盤 2）──
run pad-hole 'pad2; D text "$P" "Hole size X:" 1.0; ok'
run pad-hole-ob 'pad2; D combo "$P" "Hole shape:" Oblong; D text "$P" "Hole size X:" 1.2; D text "$P" "Y:#3" 0.6; ok'
run pad-offset 'pad2; D check "$P" "Offset shape from hole" on; sleep 1; D text "$P" "Offset X:" 0.2; ok'
run pad-die 'pad1; D check "$P" "Specify pad to die length" on; sleep 1; D text "$P" "Pad to die length:" 1.5; ok'
run pad-delay 'pad1; D check "$P" "Specify pad to die delay" on; sleep 1; D text "$P" "Pad to die delay:" 12; ok'
# ── Connections ──
run pad-zc-solid 'pad1; D tab "$P" Connections; D combo "$P" "From parent footprint" Solid; ok'
run pad-zc-none 'pad1; D tab "$P" Connections; D combo "$P" "From parent footprint" None; ok'
run pad-zc-th 'pad2; D tab "$P" Connections; D combo "$P" "From parent footprint" "Thermal relief"; D text "$P" "Relief gap:" 0.3; D text "$P" "Spoke width:" 0.4; D text "$P" "Spoke angle:" 45; ok'
run pad-knock 'pad1; D tab "$P" Connections; D combo "$P" "Pad shape" "Pad convex hull"; ok'
run pad-td 'pad1; D tab "$P" Connections; D check "$P" "Add teardrops on pad'"'"'s track connections" on; ok'
run pad-td2 'pad1; D tab "$P" Connections; D check "$P" "Prefer zone connection" off; D check "$P" "Curved edges" on; D text "$P" "Maximum length (L):" 1.5; ok'
# ── Clearance Overrides ──
run pad-clr 'pad1; D tab "$P" "Clearance Overrides"; D text "$P" "Pad clearance:" 0.2; D text "$P" "Solder mask expansion:" 0.05; D text "$P" "Solder paste clearance:" -0.03; ok'
run pad-paste-pct 'pad1; D tab "$P" "Clearance Overrides"; D text "$P" "Solder paste clearance:" -10%; ok'
run pad-paste-both 'pad1; D tab "$P" "Clearance Overrides"; D text "$P" "Solder paste clearance:" "-0.02mm - 5%"; ok'
# ── Backdrill（通孔）──
run pad-pm-top 'pad2; D tab "$P" Backdrill; D combo "$P" "Top:" Countersink; sleep 1; D text "$P" "Size:" 1.2; D text "$P" "Angle:" 90; ok'
run pad-bd-bot 'pad2; D tab "$P" Backdrill; D combo "$P" "None#3" Bottom; sleep 1; D text "$P" "Bottom backdrill size:" 1.0; ok'
echo finished >&2
