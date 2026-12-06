. /t/common.sh
open_sch sheet
select_all
xdotool key ctrl+c; sleep 1
python3 /rec/xclip.py get > /out/clip-kicad-sheet.txt 2>/out/clip-err2.txt || true
