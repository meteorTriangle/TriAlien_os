import { parse } from '../sexpr/parse';
import { serialize } from '../sexpr/serialize';
import { ParseError, SList, list, type Node } from '../sexpr/types';

/** KiCad 網表（`export` S-expression，`kicad-cli sch export netlist --format kicadsexpr` 的格式）。 */
export interface NetNode {
  ref: string;
  pin: string;
  pinfunction?: string;
  pintype?: string;
}

export interface NetEntry {
  code: number;
  name: string;
  class?: string;
  nodes: NetNode[];
}

export interface NetComponent {
  ref: string;
  value: string;
  footprint: string;
  libsource?: { lib: string; part: string; description: string };
  sheetpath?: { names: string; tstamps: string };
  tstamps: string[];
  fields: Map<string, string>;
  properties: Map<string, string>;
}

export interface NetlistInput {
  source?: string;
  date?: string;
  tool?: string;
  components?: Partial<NetComponent>[] & { ref: string }[];
  nets?: Omit<NetEntry, 'code'>[] & { name: string; nodes: NetNode[] }[];
}

/** 網表文件：保留整棵樹（未知欄位、順序不變），上面提供型別化讀取與建立。 */
export class Netlist {
  constructor(readonly root: SList) {}

  static parse(text: string): Netlist {
    const root = parse(text);
    if (root.head !== 'export') throw new ParseError(`not a netlist (head "${root.head}")`, 1, 1, 0);
    return new Netlist(root);
  }

  get version(): string {
    return this.root.text('version') ?? '';
  }

  get source(): string {
    return this.root.child('design')?.text('source') ?? '';
  }

  components(): NetComponent[] {
    const comps = this.root.child('components')?.children('comp') ?? [];
    return comps.map((c) => {
      const ls = c.child('libsource');
      const sp = c.child('sheetpath');
      const kv = (container: SList | undefined, item: string, valueIsChild: boolean): Map<string, string> => {
        const m = new Map<string, string>();
        for (const f of container?.children(item) ?? []) {
          const name = f.text('name');
          if (name === undefined) continue;
          m.set(name, valueIsChild ? (f.text('value') ?? '') : (f.argText(1) ?? ''));
        }
        return m;
      };
      const fields = new Map<string, string>();
      for (const f of c.child('fields')?.children('field') ?? []) {
        const name = f.text('name');
        if (name === undefined) continue;
        const v = f.items.find((x, i) => i > 0 && !(x instanceof SList));
        fields.set(name, v === undefined ? '' : String(v));
      }
      return {
        ref: c.text('ref') ?? '',
        value: c.text('value') ?? '',
        footprint: c.text('footprint') ?? '',
        libsource: ls ? { lib: ls.text('lib') ?? '', part: ls.text('part') ?? '', description: ls.text('description') ?? '' } : undefined,
        sheetpath: sp ? { names: sp.text('names') ?? '', tstamps: sp.text('tstamps') ?? '' } : undefined,
        tstamps: (c.child('tstamps')?.atoms() ?? []).map(String),
        fields,
        properties: kv(c, 'property', true),
      };
    });
  }

  nets(): NetEntry[] {
    const nets = this.root.child('nets')?.children('net') ?? [];
    return nets.map((n) => ({
      code: Number(n.text('code') ?? 0),
      name: n.text('name') ?? '',
      class: n.text('class'),
      nodes: n.children('node').map((nd) => ({
        ref: nd.text('ref') ?? '',
        pin: nd.text('pin') ?? '',
        pinfunction: nd.text('pinfunction'),
        pintype: nd.text('pintype'),
      })),
    }));
  }

  /** `net 名稱 → 排序後的 "REF.PIN" 清單`。比對連通性用。 */
  pinMap(): Map<string, string[]> {
    const m = new Map<string, string[]>();
    for (const n of this.nets()) m.set(n.name, n.nodes.map((x) => `${x.ref}.${x.pin}`).sort());
    return m;
  }

  serialize(): string {
    return serialize(this.root);
  }

  /** 由簡化輸入建立網表（版面與 kicad-cli 輸出相同）。 */
  static create(input: NetlistInput = {}): Netlist {
    const design = list('design', list('source', input.source ?? ''), list('date', input.date ?? ''), list('tool', input.tool ?? 'eda-core'));
    const comps = list('components');
    for (const c of input.components ?? []) {
      const comp = list('comp', list('ref', c.ref), list('value', c.value ?? ''), list('footprint', c.footprint ?? ''));
      if (c.fields && c.fields.size > 0) {
        const fields = list('fields');
        for (const [k, v] of c.fields) fields.push(v === '' ? list('field', list('name', k)) : list('field', list('name', k), v));
        comp.push(fields);
      }
      if (c.libsource) comp.push(list('libsource', list('lib', c.libsource.lib), list('part', c.libsource.part), list('description', c.libsource.description)));
      for (const [k, v] of c.properties ?? []) comp.push(list('property', list('name', k), list('value', v)));
      if (c.sheetpath) comp.push(list('sheetpath', list('names', c.sheetpath.names), list('tstamps', c.sheetpath.tstamps)));
      if (c.tstamps && c.tstamps.length > 0) comp.push(list('tstamps', ...(c.tstamps as Node[])));
      comps.push(comp);
    }
    const nets = list('nets');
    (input.nets ?? []).forEach((n, i) => {
      const net = list('net', list('code', String(i + 1)), list('name', n.name));
      if (n.class !== undefined) net.push(list('class', n.class));
      for (const nd of n.nodes) {
        const node = list('node', list('ref', nd.ref), list('pin', nd.pin));
        if (nd.pinfunction !== undefined) node.push(list('pinfunction', nd.pinfunction));
        if (nd.pintype !== undefined) node.push(list('pintype', nd.pintype));
        net.push(node);
      }
      nets.push(net);
    });
    return new Netlist(list('export', list('version', 'E'), design, comps, nets));
  }
}

export const parseNetlist = (text: string): Netlist => Netlist.parse(text);
