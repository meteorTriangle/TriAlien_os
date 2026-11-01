import { SchematicDoc, newUuid } from '@webos/eda-core';
import { L } from './lab-lib.mjs';

const P = (x, y) => ({ x, y });

/** 子圖（只放標籤，不含符號，所以不需要 instances 路徑）。 */
function child(build) {
  const d = SchematicDoc.create({ uuid: newUuid() });
  build(d);
  return d;
}

export const scenarios = {
  label_alone: (s) => s.addLabel('A', P(50.8, 50.8)),
  label_wire_only: (s) => {
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addLabel('A', P(50.8, 50.8));
  },
  label_wire_only_mid: (s) => {
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addLabel('A', P(55.88, 50.8));
  },
  label_wire_other_label: (s) => {
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addLabel('A', P(50.8, 50.8));
    s.addLabel('A', P(63.5, 50.8));
  },
  global_alone: (s) => s.addGlobalLabel('G', 'input', P(50.8, 50.8)),
  global_wire_only: (s) => {
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addGlobalLabel('G', 'input', P(50.8, 50.8));
  },
  hier_alone: (s) => s.addHierLabel('H', 'input', P(50.8, 50.8)),
  label_one_pin: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    s.addWire(r.p2, P(r.p2.x + 10.16, r.p2.y));
    s.addLabel('A', P(r.p2.x + 10.16, r.p2.y));
  },
  label_one_pin_direct: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    s.addLabel('A', r.p2);
  },
  global_one_pin: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    s.addWire(r.p2, P(r.p2.x + 10.16, r.p2.y));
    s.addGlobalLabel('G', 'input', P(r.p2.x + 10.16, r.p2.y));
  },
  label_two_pins: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    const q = L.part(s, 'passive', 'passive', P(76.2, 76.2), 'R2');
    for (const p of [r.p2, q.p2]) {
      s.addWire(p, P(p.x + 10.16, p.y));
      s.addLabel('A', P(p.x + 10.16, p.y));
    }
    s.addNoConnect(r.p1);
    s.addNoConnect(q.p1);
  },
  nc_dangling: (s) => s.addNoConnect(P(50.8, 50.8)),
  nc_connected: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    const q = L.part(s, 'passive', 'passive', P(76.2, 76.2), 'R2');
    s.addWire(r.p2, P(r.p2.x + 5.08, r.p2.y));
    s.addWire(P(r.p2.x + 5.08, r.p2.y), P(q.p2.x + 5.08, q.p2.y));
    s.addWire(P(q.p2.x + 5.08, q.p2.y), q.p2);
    s.addNoConnect(r.p2);
    s.addNoConnect(r.p1);
    s.addNoConnect(q.p1);
  },
  nc_wire_label: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    s.addWire(r.p2, P(r.p2.x + 5.08, r.p2.y));
    s.addLabel('A', P(r.p2.x + 5.08, r.p2.y));
    s.addNoConnect(r.p2);
    s.addNoConnect(r.p1);
  },
  wire_chain: (s) => {
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addWire(P(63.5, 50.8), P(63.5, 63.5));
  },
  wire_one_end: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    s.addWire(r.p2, P(r.p2.x + 10.16, r.p2.y));
    s.addNoConnect(r.p1);
  },
  wire_bus_dangling: (s) => s.addBus(P(50.8, 50.8), P(63.5, 50.8)),
  wire_diag: (s) => s.addWire(P(50.8, 50.8), P(63.5, 55.88)),
  junction_four: (s) => {
    for (const [dx, dy] of [[10.16, 0], [-10.16, 0], [0, 10.16], [0, -10.16]]) s.addWire(P(76.2, 76.2), P(76.2 + dx, 76.2 + dy));
    s.addJunction(P(76.2, 76.2));
  },
  junction_four_cross: (s) => {
    s.addWire(P(66.04, 76.2), P(86.36, 76.2));
    s.addWire(P(76.2, 66.04), P(76.2, 86.36));
    s.addJunction(P(76.2, 76.2));
  },
  junction_three: (s) => {
    for (const [dx, dy] of [[10.16, 0], [-10.16, 0], [0, 10.16]]) s.addWire(P(76.2, 76.2), P(76.2 + dx, 76.2 + dy));
    s.addJunction(P(76.2, 76.2));
  },
  junction_missing_t: (s) => {
    s.addWire(P(66.04, 76.2), P(86.36, 76.2));
    s.addWire(P(76.2, 76.2), P(76.2, 86.36));
  },
  dup_ref: (s) => {
    L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    L.part(s, 'passive', 'passive', P(76.2, 76.2), 'R1');
  },
  dup_ref_diff_lib: (s) => {
    L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    L.part(s, 'input', 'passive', P(76.2, 76.2), 'R1');
  },
  unannotated: (s) => {
    L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R?');
    L.power(s, 'VCC', P(120.65, 50.8), '#PWR?', 'power_in');
  },
  multiunit_missing: (s) => L.multi(s, P(76.2, 50.8), 'U1', 1),
  multiunit_ok: (s) => {
    L.multi(s, P(76.2, 50.8), 'U1', 1);
    L.multi(s, P(76.2, 76.2), 'U1', 2);
  },
  multiunit_extra: (s) => L.multi(s, P(76.2, 50.8), 'U1', 3),
  multiunit_dup_unit: (s) => {
    L.multi(s, P(76.2, 50.8), 'U1', 1);
    L.multi(s, P(76.2, 76.2), 'U1', 1);
  },
  sheet_mismatch: (s, extra) => {
    const sh = s.addSheet({ at: P(50.8, 50.8), size: P(25.4, 12.7), name: 'Sub', file: 'child.kicad_sch', uuid: newUuid(), project: 'lab', page: '2' });
    s.addSheetPin(sh, 'A', 'input', P(50.8, 55.88), 180);
    extra.sheets = { 'child.kicad_sch': child((d) => d.addHierLabel('B', 'input', P(50.8, 50.8))) };
  },
  sheet_match: (s, extra) => {
    const sh = s.addSheet({ at: P(50.8, 50.8), size: P(25.4, 12.7), name: 'Sub', file: 'child.kicad_sch', uuid: newUuid(), project: 'lab', page: '2' });
    s.addSheetPin(sh, 'A', 'input', P(50.8, 55.88), 180);
    extra.sheets = { 'child.kicad_sch': child((d) => d.addHierLabel('A', 'input', P(50.8, 50.8))) };
  },
  sheet_pin_wire: (s, extra) => {
    const sh = s.addSheet({ at: P(50.8, 50.8), size: P(25.4, 12.7), name: 'Sub', file: 'child.kicad_sch', uuid: newUuid(), project: 'lab', page: '2' });
    s.addSheetPin(sh, 'A', 'input', P(50.8, 55.88), 180);
    s.addWire(P(50.8, 55.88), P(40.64, 55.88));
    extra.sheets = { 'child.kicad_sch': child((d) => d.addHierLabel('A', 'input', P(50.8, 50.8))) };
  },
  dup_sheet_names: (s, extra) => {
    s.addSheet({ at: P(50.8, 50.8), size: P(25.4, 12.7), name: 'Sub', file: 'child.kicad_sch', uuid: newUuid(), project: 'lab', page: '2' });
    s.addSheet({ at: P(101.6, 50.8), size: P(25.4, 12.7), name: 'Sub', file: 'child.kicad_sch', uuid: newUuid(), project: 'lab', page: '3' });
    extra.sheets = { 'child.kicad_sch': child(() => {}) };
  },
  bus_label_plain: (s) => {
    s.addBus(P(50.8, 50.8), P(76.2, 50.8));
    s.addLabel('A', P(50.8, 50.8));
  },
  bus_label_vec: (s) => {
    s.addBus(P(50.8, 50.8), P(76.2, 50.8));
    s.addLabel('D[0..3]', P(50.8, 50.8));
    s.addLabel('D[0..3]', P(76.2, 50.8));
  },
  net_label_vec: (s) => {
    s.addWire(P(50.8, 50.8), P(76.2, 50.8));
    s.addLabel('D[0..3]', P(50.8, 50.8));
  },
  bus_to_net: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    s.addBus(r.p2, P(r.p2.x + 10.16, r.p2.y));
    s.addLabel('D[0..3]', P(r.p2.x + 10.16, r.p2.y));
    s.addNoConnect(r.p1);
  },
  bus_entry_ok: (s) => {
    s.addBus(P(50.8, 50.8), P(50.8, 76.2));
    s.addLabel('D[0..3]', P(50.8, 50.8));
    s.addBusEntry(P(50.8, 55.88), P(2.54, 2.54));
    s.addWire(P(53.34, 58.42), P(66.04, 58.42));
    s.addLabel('D1', P(66.04, 58.42));
  },
  bus_entry_bad_name: (s) => {
    s.addBus(P(50.8, 50.8), P(50.8, 76.2));
    s.addLabel('D[0..3]', P(50.8, 50.8));
    s.addBusEntry(P(50.8, 55.88), P(2.54, 2.54));
    s.addWire(P(53.34, 58.42), P(66.04, 58.42));
    s.addLabel('X9', P(66.04, 58.42));
  },
  pin_input_alone: (s) => {
    const r = L.part(s, 'input', 'input', P(76.2, 50.8), 'U1');
    s.addNoConnect(r.p2);
  },
  pin_input_two: (s) => {
    const r = L.part(s, 'input', 'input', P(76.2, 50.8), 'U1');
    s.addWire(r.p2, P(r.p2.x + 10.16, r.p2.y));
    s.addNoConnect(r.p1);
  },
  pin_input_label: (s) => {
    const r = L.part(s, 'input', 'passive', P(76.2, 50.8), 'U1');
    s.addWire(r.p1, P(r.p1.x - 10.16, r.p1.y));
    s.addLabel('A', P(r.p1.x - 10.16, r.p1.y));
    s.addNoConnect(r.p2);
  },
  pin_unconnected_types: (s) => {
    L.part(s, 'unspecified', 'free', P(76.2, 50.8), 'U1');
    L.part(s, 'no_connect', 'power_out', P(76.2, 76.2), 'U2');
    L.part(s, 'output', 'tri_state', P(76.2, 101.6), 'U3');
  },
  power_floating: (s) => {
    L.power(s, 'VCC', P(76.2, 50.8), '#PWR01', 'power_in');
  },
  power_flagged: (s) => {
    L.power(s, 'VCC', P(76.2, 50.8), '#PWR01', 'power_in');
    L.power(s, 'PWR_FLAG', P(76.2, 50.8), '#FLG01', 'power_out');
  },
  power_wire_flag: (s) => {
    const r = L.part(s, 'power_in', 'passive', P(76.2, 50.8), 'U1');
    s.addNoConnect(r.p2);
    s.addWire(r.p1, P(r.p1.x - 5.08, r.p1.y));
    L.power(s, 'VCC', P(r.p1.x - 5.08, r.p1.y), '#PWR01', 'power_in');
  },
  similar_power: (s) => {
    L.power(s, 'VCC', P(76.2, 50.8), '#PWR01', 'power_in');
    L.power(s, 'Vcc', P(101.6, 50.8), '#PWR02', 'power_in');
  },
  similar_label_power: (s) => {
    L.power(s, 'VCC', P(76.2, 50.8), '#PWR01', 'power_in');
    s.addWire(P(101.6, 50.8), P(114.3, 50.8));
    s.addLabel('vcc', P(101.6, 50.8));
    s.addLabel('vcc', P(114.3, 50.8));
  },
  similar_labels: (s) => {
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addLabel('Abc', P(50.8, 50.8));
    s.addWire(P(50.8, 76.2), P(63.5, 76.2));
    s.addLabel('abc', P(50.8, 76.2));
  },
  unresolved_var: (s) => s.addText('hello ${NOPE}', P(50.8, 50.8)),
  off_grid_symbol: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    s.addNoConnect(r.p1);
    L.part(s, 'passive', 'passive', P(100.33, 76.2), 'R2');
  },
  global_single: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    s.addWire(r.p2, P(r.p2.x + 5.08, r.p2.y));
    s.addGlobalLabel('G', 'input', P(r.p2.x + 5.08, r.p2.y));
    s.addNoConnect(r.p1);
  },
  label_multi_wires: (s) => {
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addWire(P(63.5, 50.8), P(63.5, 63.5));
    s.addLabel('A', P(63.5, 50.8));
  },
  label_on_junction_three: (s) => {
    for (const [dx, dy] of [[10.16, 0], [-10.16, 0], [0, 10.16]]) s.addWire(P(76.2, 76.2), P(76.2 + dx, 76.2 + dy));
    s.addJunction(P(76.2, 76.2));
    s.addLabel('A', P(76.2, 76.2));
  },
  dnp_symbol: (s) => {
    L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
  },
  label_remote: (s) => {
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addLabel('A', P(50.8, 50.8));
    const r = L.part(s, 'passive', 'passive', P(76.2, 101.6), 'R1');
    s.addWire(r.p2, P(r.p2.x + 10.16, r.p2.y));
    s.addLabel('A', P(r.p2.x + 10.16, r.p2.y));
    s.addNoConnect(r.p1);
  },
  label_remote_two_pins: (s) => {
    const r = L.part(s, 'passive', 'passive', P(76.2, 101.6), 'R1');
    const q = L.part(s, 'passive', 'passive', P(76.2, 127), 'R2');
    for (const p of [r.p2, q.p2]) {
      s.addWire(p, P(p.x + 10.16, p.y));
      s.addLabel('A', P(p.x + 10.16, p.y));
    }
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addLabel('A', P(50.8, 50.8));
    s.addNoConnect(r.p1);
    s.addNoConnect(q.p1);
  },
  nc_wire_only: (s) => {
    s.addWire(P(50.8, 50.8), P(63.5, 50.8));
    s.addNoConnect(P(50.8, 50.8));
  },
  nc_label_only: (s) => {
    s.addLabel('A', P(50.8, 50.8));
    s.addNoConnect(P(50.8, 50.8));
  },
  pins_touch: (s) => {
    L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    L.part(s, 'passive', 'passive', P(91.44, 50.8), 'R2');
  },
  pins_touch_input: (s) => {
    L.part(s, 'input', 'passive', P(76.2, 50.8), 'R1');
    L.part(s, 'passive', 'passive', P(91.44, 50.8), 'R2');
  },
  multiunit_diff_fp: (s) => {
    L.multi(s, P(76.2, 50.8), 'U1', 1, { footprint: 'A:B' });
    L.multi(s, P(76.2, 76.2), 'U1', 2, { footprint: 'C:D' });
  },
  multiunit_diff_value: (s) => {
    L.multi(s, P(76.2, 50.8), 'U1', 1, { value: 'x' });
    L.multi(s, P(76.2, 76.2), 'U1', 2, { value: 'y' });
  },
  child_checks: (s, extra) => {
    const uuid = newUuid();
    s.addSheet({ at: P(50.8, 50.8), size: P(25.4, 12.7), name: 'Sub', file: 'child.kicad_sch', uuid, project: 'lab', page: '2' });
    extra.sheets = {
      'child.kicad_sch': child((d) => {
        d.addLabel('A', P(50.8, 50.8));
        d.addWire(P(76.2, 76.2), P(88.9, 76.2));
        d.addNoConnect(P(101.6, 101.6));
        d.addWire(P(110.12, 50.8), P(120.65, 50.8));
        d.addGlobalLabel('G', 'input', P(50.8, 127));
        L.part(d, 'passive', 'passive', P(76.2, 152.4), 'R1', { path: `/${s.uuid}/${uuid}` });
      }),
    };
  },
  field_whitespace: (s) => {
    const n = L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1');
    void n;
    const sym = s.symbolNodes()[0];
    s.setSymbolProperty(sym, ' Spaced ', 'x');
  },
  sym_dnp: (s) => L.part(s, 'passive', 'passive', P(76.2, 50.8), 'R1'),
};
