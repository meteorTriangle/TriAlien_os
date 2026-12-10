// 佈線的障礙物模型（16-A2）：obst 板（routedemo.py，KiCad 存出的 base-obst）上的碰撞與間距。
import { describe, expect, it } from 'vitest';
import { extractBoard, parse } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { RouteWorld, type Collision } from './route-world';

const DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'route');
const BASE = fs.readFileSync(path.join(DIR, 'base-obst.kicad_pcb'), 'utf8');
const RULES = JSON.parse(fs.readFileSync(path.join(DIR, 'rules-obst.kicad_pro'), 'utf8')) as unknown;

const world = (text = BASE, project: unknown = RULES): RouteWorld => new RouteWorld(extractBoard(parse(text)), project);
const brief = (c: Collision[]): string[] =>
  c.map((h) => `${h.obstacle.okind}:${h.obstacle.net || '-'}:${h.need}:${h.source}:${h.dist.toFixed(3)}`).sort();
const P = (x: number, y: number) => ({ x, y });

/** 在檔尾（板子那一層的 embedded_fonts 前面，封裝裡也有同樣的一行）插入物件。 */
const withItem = (sexpr: string): string => BASE.replace(/\n\t\(embedded_fonts no\)\n\)\s*$/, `\n${sexpr}\n\t(embedded_fonts no)\n)\n`);

describe('RouteWorld（16-A2）', () => {
  it('焊盤：A 網路往 P1（X1，Power 0.3）靠近，邊緣差 0.3 以內才算碰到', () => {
    const w = world();
    // P1 直徑 1.6 在 (102.5,93)，左緣 101.7；線寬 0.2
    expect(w.segmentHits(P(92.5, 93), P(101, 93), 0.2, 'F.Cu', 'A')).toEqual([]);
    expect(brief(w.segmentHits(P(92.5, 93), P(101.5, 93), 0.2, 'F.Cu', 'A'))).toEqual(["pad:X1:0.3:netclass 'Power':0.100"]);
    // 穿過去：重疊
    expect(brief(w.segmentHits(P(92.5, 93), P(103.5, 93), 0.2, 'F.Cu', 'A'))).toEqual(["pad:X1:0.3:netclass 'Power':-0.900"]);
    // 通孔焊盤在每一層都是障礙
    expect(brief(w.segmentHits(P(92.5, 93), P(101.5, 93), 0.2, 'B.Cu', 'A'))).toEqual(["pad:X1:0.3:netclass 'Power':0.100"]);
  });

  it('同網路的物件不算；沒有網路的線頭碰到什麼都算（推定）', () => {
    const w = world();
    // 從 S1.1（A）出發，蓋在自己的焊盤上
    expect(w.segmentHits(P(92.5, 93), P(95, 93), 0.2, 'F.Cu', 'A')).toEqual([]);
    expect(brief(w.segmentHits(P(92.5, 93), P(95, 93), 0.2, 'F.Cu', ''))).toEqual(["pad:A:0.2:netclass 'Default':-0.100"]);
  });

  it('SMD 焊盤只在自己那層：B 網路往 U2 的焊盤靠近', () => {
    const w = world();
    // U2 的焊盤 1.5×0.9，左緣 101.75；y=102 在 3、4 號焊盤之間（間隙 0.37），所以要到角落附近才碰到
    expect(w.segmentHits(P(92.5, 102), P(101.5, 102), 0.2, 'F.Cu', 'B')).toEqual([]);
    const f = brief(w.segmentHits(P(92.5, 102), P(101.7, 102), 0.2, 'F.Cu', 'B'));
    expect(f).toEqual(["pad:X4:0.2:netclass 'Default':0.092", "pad:X5:0.2:netclass 'Default':0.092"]);
    expect(w.segmentHits(P(92.5, 102), P(110, 102), 0.2, 'B.Cu', 'B')).toEqual([]);
  });

  it('走線與過孔：C 網路穿過 Y 的走線、靠近 Z 的過孔', () => {
    const w = world();
    expect(brief(w.segmentHits(P(92.5, 108), P(101.5, 108), 0.2, 'F.Cu', 'C'))).toEqual(["track:Y:0.2:netclass 'Default':-0.200"]);
    // Z 的過孔直徑 0.6 在 (106,108)，左緣 105.7
    expect(w.segmentHits(P(101, 108), P(105.3, 108), 0.2, 'F.Cu', 'C')).toEqual([]);
    expect(brief(w.segmentHits(P(101, 108), P(105.5, 108), 0.2, 'F.Cu', 'C'))).toEqual(["via:Z:0.2:netclass 'Default':0.100"]);
  });

  it('板框：Edge.Cuts 的中心線，要求 Board Setup 的 copper edge clearance（預設 0.5）', () => {
    const w = world();
    expect(w.segmentHits(P(91, 99), P(91, 100), 0.2, 'F.Cu', 'A')).toEqual([]);
    expect(brief(w.segmentHits(P(90.5, 99), P(90.5, 100), 0.2, 'B.Cu', 'A'))).toEqual(['edge:-:0.5:board setup:0.400']);
  });

  it('網路類別取較大的；Board Setup 的最小間距更大時用它', () => {
    // X1 自己（Power 0.3）靠近 A 的焊盤 S1
    const w = world();
    expect(w.segmentHits(P(102.5, 93), P(93.6, 93), 0.4, 'F.Cu', 'X1')).toEqual([]);
    expect(brief(w.segmentHits(P(102.5, 93), P(93.5, 93), 0.4, 'F.Cu', 'X1'))).toEqual(["pad:A:0.3:netclass 'Power':0.200"]);
    const strict = { ...(RULES as object), board: { design_settings: { rules: { min_clearance: 0.4 } } } };
    expect(brief(world(BASE, strict).segmentHits(P(92.5, 93), P(101.5, 93), 0.2, 'F.Cu', 'A'))).toEqual(['pad:X1:0.4:board minimum clearance:0.100']);
  });

  it('焊盤的本地間距優先於網路類別', () => {
    const text = BASE.replace(/(\(property "Reference" "P1"[\s\S]*?\(drill 0\.8\))/, '$1\n\t\t\t(clearance 0.5)');
    expect(text).not.toBe(BASE);
    expect(brief(world(text).segmentHits(P(92.5, 93), P(101.2, 93), 0.2, 'F.Cu', 'A'))).toEqual(['pad:X1:0.5:pad:0.400']);
  });

  it('禁止區：tracks not_allowed 擋走線，vias allowed 不擋過孔', () => {
    const keepout = `\t(zone (net 0) (net_name "") (layers "F.Cu") (uuid "d0000000-0000-0000-0000-000000000001") (hatch edge 0.5)
\t\t(connect_pads (clearance 0)) (min_thickness 0.25)
\t\t(keepout (tracks not_allowed) (vias allowed) (pads allowed) (copperpour allowed) (footprints allowed))
\t\t(fill (thermal_gap 0.5) (thermal_bridge_width 0.5))
\t\t(polygon (pts (xy 95 96) (xy 98 96) (xy 98 99) (xy 95 99))))`;
    const w = world(withItem(keepout));
    expect(brief(w.segmentHits(P(93, 97.5), P(99, 97.5), 0.2, 'F.Cu', 'A'))).toEqual(['keepout:-:0:rule area:-0.100']);
    expect(w.segmentHits(P(93, 97.5), P(99, 97.5), 0.2, 'B.Cu', 'A')).toEqual([]);
    expect(w.segmentHits(P(93, 95.5), P(99, 95.5), 0.2, 'F.Cu', 'A')).toEqual([]);
    expect(w.viaHits(P(96.5, 97.5), 0.6, ['F.Cu', 'B.Cu'], 'A')).toEqual([]);
  });

  it('過孔：跨過的每一層都查，同一個障礙只算一次', () => {
    const w = world();
    expect(brief(w.viaHits(P(101.3, 93), 0.6, ['F.Cu', 'B.Cu'], 'A'))).toEqual(["pad:X1:0.3:netclass 'Power':0.100"]);
    expect(w.viaHits(P(100, 93), 0.6, ['F.Cu', 'B.Cu'], 'A')).toEqual([]);
  });
});
