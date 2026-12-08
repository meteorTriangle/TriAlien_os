// 板上其他物件的節點（15-D）：點（Place › Place Point）。格式照 rec-pcb9 point 存出的檔：
// `(point (at 93 92) (size 1) (layer "F.SilkS") (uuid …))`，大小預設 1 mm、層是作用層。
import { list, newUuid, type SList, type Vec2 } from '@webos/eda-core';
import { round6 } from '../shared/kicad-props';

export function pointNode(at: Vec2, layer: string, size = 1, uuid = true): SList {
  const n = list('point', list('at', round6(at.x), round6(at.y)), list('size', round6(size)), list('layer', layer));
  if (uuid) n.push(list('uuid', newUuid()));
  return n;
}
