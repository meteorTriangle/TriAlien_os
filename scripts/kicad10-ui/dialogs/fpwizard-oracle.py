# KiCad 10.0.8 封裝精靈的對照資料（14-E）：在容器內直接載入 /usr/share/kicad/scripting/plugins 的 Python 精靈，
# 列出每個精靈的參數頁、參數（名稱、型別、預設值、提示、標號），用預設值（以及 CASES 裡的變化）產生封裝，
# 以 KiCad 的 kicad_sexpr 寫成 .kicad_mod，全部寫進 /out/fpwizard.json。
# 執行方式：docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges \
#   -v scripts/kicad10-ui/dialogs:/t:ro -v <輸出目錄>:/out --entrypoint python3 webos-kicad-ui:10.0.8 /t/fpwizard-oracle.py
import importlib, inspect, json, os, sys, tempfile, traceback

PLUG = '/usr/share/kicad/scripting/plugins'
sys.path.insert(0, PLUG)
import pcbnew
import FootprintWizardBase as B

# 每個精靈額外跑的參數組合：{精靈名稱: [ {(頁, 參數): 值}, … ]}
CASES = json.load(open('/t/fpwizard-cases.json')) if os.path.exists('/t/fpwizard-cases.json') else {}


def wizards():
    # 跟 KiCad 一樣以模組匯入時呼叫的 register() 為準（抽象基底類別不會註冊）
    found = []
    def reg(self):
        found.append((type(self).__module__, type(self)))
    pcbnew.FootprintWizardPlugin.register = reg
    B.FootprintWizard.register = reg
    for f in sorted(os.listdir(PLUG)):
        if not f.endswith('.py') or f in ('FootprintWizardBase.py', 'PadArray.py', '__init__.py'):
            continue
        try:
            importlib.import_module(f[:-3])
        except Exception:
            print('import fail', f, traceback.format_exc(), file=sys.stderr)
    return found


def params(w):
    out = []
    for i in range(w.GetNumParameterPages()):
        page = w.GetParameterPageName(i)
        out.append({
            'page': page,
            'names': list(w.GetParameterNames(i)),
            'types': list(w.GetParameterTypes(i)),
            'values': list(w.GetParameterValues(i)),
            'hints': list(w.GetParameterHints(i)),
            'designators': list(w.GetParameterDesignators(i)),
        })
    return out


def build(w):
    fp = w.GetFootprint()
    msgs = w.GetBuildMessages()
    if fp is None:
        return None, msgs
    d = tempfile.mkdtemp(suffix='.pretty')
    io = pcbnew.PCB_IO_KICAD_SEXPR()
    io.FootprintSave(d, fp)
    files = os.listdir(d)
    text = open(os.path.join(d, files[0])).read() if files else None
    return text, msgs


res = []
for mod, cls in wizards():
    w = cls()
    try:
        value = w.GetValue()
    except Exception:
        value = None
    entry = {'module': mod, 'class': cls.__name__, 'name': w.GetName(), 'description': w.GetDescription(), 'value': value, 'image': w.GetImage(), 'params': params(w), 'runs': []}
    runs = [{}] + CASES.get(w.GetName(), [])
    for case in runs:
        w = cls()
        try:
            for key, v in case.items():
                page, name = key.split('|', 1)
                w.GetParam(page, name).SetValue(v)
            # GUI 的流程：參數改完後重新取得參數清單，再建封裝
            text, msgs = build(w)
            errs = [e for e in (w.GetParameterErrors(i) for i in range(w.GetNumParameterPages()))]
            entry['runs'].append({'set': case, 'footprint': text, 'messages': msgs, 'errors': [list(e) for e in errs]})
        except Exception:
            entry['runs'].append({'set': case, 'exception': traceback.format_exc()})
    res.append(entry)
    print(mod, cls.__name__, w.GetName(), file=sys.stderr)

json.dump(res, open('/out/fpwizard.json', 'w'), indent=1)
print('done', len(res), file=sys.stderr)
