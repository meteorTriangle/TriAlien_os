#!/usr/bin/env python3
# 錄製用：在 closeup 板（pcbdemo.py 產生的）最後一個右括號之前插入頂層物件（一行一個 S 式），給 rec-pcb30 之後的網路實驗用。
# 用法：python3 pcbpatch.py <板.kicad_pcb> '<S 式>' ['<S 式>' …]
import sys

p = sys.argv[1]
t = open(p).read()
i = t.rstrip().rindex(')')
t = t[:i] + ''.join('\t' + s + '\n' for s in sys.argv[2:]) + t[i:]
open(p, 'w').write(t)
