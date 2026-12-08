#!/usr/bin/env python3
# 15-E 覆銅填充的對照答案：用 KiCad 10.0.8 的 pcbnew 模組（kicad/kicad:10.0.8 映像）把電路板上所有覆銅重新填充，
# 存出填充後的板，並把每個覆銅、每一層的填充多邊形與面積寫成 JSON。只把 KiCad 當黑箱（輸入檔 → 輸出檔），
# 不讀它的原始碼。
# 用法（在板子所在目錄）：scripts/kicad-py-docker.sh zonefill.py <輸入.kicad_pcb> <輸出.kicad_pcb> <輸出.json>
# JSON：{"zones": [{"index", "uuid", "net", "name", "priority", "layers": {"F.Cu": {"area": mm², "polys": [
#   {"outline": [[x, y], …], "holes": [[[x, y], …], …]}, …]}}}]}，座標 mm（nm 整數 ÷ 1e6）。
import json
import sys

import pcbnew


def ring(chain):
    return [[chain.CPoint(i).x / 1e6, chain.CPoint(i).y / 1e6] for i in range(chain.PointCount())]


def polys(sps):
    out = []
    for i in range(sps.OutlineCount()):
        out.append({
            'outline': ring(sps.Outline(i)),
            'holes': [ring(sps.Hole(i, h)) for h in range(sps.HoleCount(i))],
        })
    return out


def main():
    src, dst, js = sys.argv[1:4]
    board = pcbnew.LoadBoard(src)
    board.BuildConnectivity()
    zones = list(board.Zones())
    filler = pcbnew.ZONE_FILLER(board)
    filler.Fill(zones)
    pcbnew.SaveBoard(dst, board)
    out = []
    for idx, z in enumerate(zones):
        layers = {}
        for layer in z.GetLayerSet().Seq():
            if not z.HasFilledPolysForLayer(layer):
                continue
            sps = z.GetFilledPolysList(layer)
            layers[board.GetLayerName(layer)] = {'area': sps.Area() / 1e12, 'polys': polys(sps)}
        out.append({
            'index': idx,
            'uuid': z.m_Uuid.AsString(),
            'net': z.GetNetname(),
            'name': z.GetZoneName(),
            'priority': z.GetAssignedPriority(),
            'keepout': z.GetIsRuleArea(),
            'layers': layers,
        })
    with open(js, 'w') as f:
        json.dump({'zones': out}, f)


main()
