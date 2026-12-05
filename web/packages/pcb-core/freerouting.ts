// Specctra DSN 匯出與 SES（Session）匯入（Phase 16 選配 Freerouting 介面）
import type { BoardShape, Vec2 } from '@webos/eda-core';

export function exportSpecctraDsn(board: BoardShape, designName = 'board'): string {
  const lines: string[] = [
    `(pcb "${designName}.dsn"`,
    '  (parser (string_quote ") (space_in_quoted_tokens on) (host_cad "TriAlien_os") (host_version "10.0"))',
    '  (resolution mm 10000)',
    '  (unit mm)',
    '  (structure',
  ];
  for (const l of board.copperLayers) {
    lines.push(`    (layer ${l} (type signal))`);
  }
  if (board.outline.length > 0) {
    const pts = board.outline[0]!.map((p) => `${p.x.toFixed(4)} ${p.y.toFixed(4)}`).join(' ');
    lines.push(`    (boundary (path signal 0 ${pts}))`);
  }
  lines.push('  )');
  lines.push('  (network');
  for (const n of board.nets) {
    if (!n.name) continue;
    lines.push(`    (net "${n.name}")`);
  }
  lines.push('  )');
  lines.push('  (wiring)');
  lines.push(')');
  return `${lines.join('\n')}\n`;
}

export interface SesWire {
  net: string;
  layer: string;
  widthMm: number;
  points: Vec2[];
}

/** 解析 Specctra SES 中的 `(wire (path <layer> <width> x1 y1 ...))` 走線。 */
export function parseSpecctraSes(sesText: string): SesWire[] {
  const wires: SesWire[] = [];
  let curNet = '';
  const netRe = /\(net\s+"?([^"\s)]+)"?/g;
  const wireRe = /\(wire\s+\(path\s+([^\s]+)\s+([0-9.]+)\s+([^)]+)\)/g;
  let m: RegExpExecArray | null;
  const netPositions: { idx: number; name: string }[] = [];
  while ((m = netRe.exec(sesText)) !== null) {
    netPositions.push({ idx: m.index, name: m[1]! });
  }
  while ((m = wireRe.exec(sesText)) !== null) {
    for (const np of netPositions) {
      if (np.idx < m.index) curNet = np.name;
    }
    const layer = m[1]!;
    const widthMm = Number(m[2]) / 10000;
    const nums = m[3]!.trim().split(/\s+/).map(Number);
    const points: Vec2[] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) {
      points.push({ x: nums[i]! / 10000, y: nums[i + 1]! / 10000 });
    }
    if (points.length >= 2) wires.push({ net: curNet, layer, widthMm, points });
  }
  return wires;
}
