# 產生 fpwizard-oracle.py 用的參數變化（fpwizard-cases.json）：每個參數單獨改成幾個值，再加上幾組結構性的組合。
# 只用精靈公開的參數清單（oracle 第一次輸出的 params）當輸入，不看精靈原始碼（14-E，D14-13：只依輸出重做）。
# 用法：python3 fpwizard-cases.py <fpwizard.json> > fpwizard-cases.json
import ast, json, sys

d = json.load(open(sys.argv[1]))


def variants(t, v, name):
    if t == 'bool':
        return ['0' if v in ('1', 'True', 'true') else '1']
    if t == 'integer':
        n = int(v)
        out = [n + 1, n + 2, max(n - 1, 0), n * 2 if n > 0 else 3]
        if 'count' in name.lower() or name in ('n', 'nx', 'ny', 'columns', 'rows', 'steps', 'bands'):
            out += [1, 3]
        return [str(x) for x in dict.fromkeys(out) if x != n]
    if t in ('mm', 'degrees', 'float', 'mils'):
        x = float(v)
        if t == 'degrees':
            out = [30.0, 45.0, -90.0, 7.5]
        else:
            out = [round(x * 1.5, 4), round(x * 0.5, 4), round(x + 0.13, 4)] if x != 0 else [0.25, 1.0]
        return [('%g' % y) for y in dict.fromkeys(out) if y != x]
    if t == 'string':
        if 'Error Correction' in name:
            return ['L', 'Q', 'H']
        if name == 'Contents':
            return ['A', 'WEBOS-123', 'https://example.com/kicad', '0123456789']
        return [v + 'X']
    return []


extra = {
    'SOIC': [{'Pads|row count': '1'}, {'Pads|pad count': '7'}, {'Body|silk screen inside': '1', 'Pads|pad count': '8'}],
    'S-DIP': [{'Pads|row count': '1'}, {'Pads|pad count': '7'}, {'Body|silk screen inside': '1', 'Pads|pad count': '8'}],
    'ZIP': [{'Pads|line count': '1'}, {'Pads|pad count': '7'}, {'Pads|line count': '3', 'Pads|pad count': '9'}],
    'ZOIC': [{'Pads|line count': '1'}, {'Pads|pad count': '7'}, {'Pads|line count': '3', 'Pads|pad count': '9'}],
    'QFN': [{'EPad|epad': '0', 'EPad|thermal vias': '1'}, {'EPad|thermal vias': '1'}, {'EPad|thermal vias': '1', 'EPad|x divisions': '2', 'EPad|y divisions': '3'},
            {'Pads|nx': '4', 'Pads|ny': '6', 'Package|width': '3', 'Package|height': '4', 'EPad|width': '1.5', 'EPad|length': '2.5', 'Pads|pitch': '0.5'}],
    'QFP': [{'Pads|n': '32', 'Pads|pitch': '0.8', 'Package|width': '7', 'Package|height': '7', 'Pads|horizontal spacing': '8.4', 'Pads|vertical spacing': '8.4'}, {'Pads|n': '30'}],
    'BGA': [{'Pads|columns': '3', 'Pads|rows': '7'}, {'Pads|columns': '26', 'Pads|rows': '26', 'Package|width': '27', 'Package|length': '27'}],
    'Circular Pad Array': [{'Pads|rectangle': '1', 'Pads|pad 1 rectangle': '1'}, {'Pad rotation|pad rotation': '1', 'Pad rotation|pad angle offset': '15', 'Pads|rectangle': '1'},
                           {'Numbering|clockwise': '0', 'Numbering|initial': '5', 'Pads|angle': '30'}, {'Pads|drill': '0'}],
    'Micromatch SMD connectors': [{'Pads|pad count': '20'}, {'Pads|pad count': '5'}, {'Body|draw lock': '0', 'Pads|pad count': '12'}],
    'FPC (SMT connector)': [{'Pads|n': '4'}, {'Pads|n': '13', 'Pads|pitch': '1.0'}],
    'Touch Slider': [{'Pads|steps': '6', 'Pads|bands': '3'}, {'Pads|steps': '2', 'Pads|bands': '1'}],
    'ScrollWheel': [{'Pads|steps': '5', 'Pads|bands': '3'}, {'Pads|edge_silkscreen': '0', 'Pads|full_silkscreen': '0'}],
    'Mutualcap Touch Button': [{'Pads|Width': '20', 'Pads|Height': '8'}],
    '2D Barcode QRCode': [{'Barcode|Negative': '1', 'Barcode|Border Margin (Px)': '2'}, {'Barcode|Use SilkS layer': '1', 'Barcode|Use Cu layer': '0'},
                          {'Barcode|Type Number': '5', 'Barcode|Error Correction Level': 'H'}, {'Caption|Enabled': '0'}],
    'BARCODE USS-39': [{'Caption|Enabled': '0'}, {'Barcode|Contents': 'abc-12 $/+%.'}],
    'DemoArc': [{'demo|angle': '-90'}, {'demo|angle': '270', 'demo|centerX': '1', 'demo|centerY': '-2'}],
}

cases = {}
for w in d:
    params = ast.literal_eval(w['params']) if isinstance(w['params'], str) else w['params']
    out = []
    for p in params:
        for n, t, v in zip(p['names'], p['types'], p['values']):
            for x in variants(t, v, n):
                out.append({f"{p['page']}|{n}": x})
    out += extra.get(w['name'], [])
    cases[w['name']] = out
json.dump(cases, sys.stdout, indent=1)
print(sum(len(v) for v in cases.values()), 'cases', file=sys.stderr)
