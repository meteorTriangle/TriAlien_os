import { loadDesign, buildGraph } from '@webos/sch-tools';
import { describe, expect, it } from 'vitest';
import { demoDocument } from './demo';
import { messageFields, type MessageContext } from './msg-panel';

const design = loadDesign(demoDocument(), undefined, { projectName: 'demo' });
const graph = buildGraph(design);
const ctx: MessageContext = { sheet: design.sheets[0]!, projectName: 'demo', graph: () => graph, netclass: 'Default', length: (mm) => `${Math.round(mm / 0.0254)} mils` };

describe('message panel fields', () => {
  it('lists symbol data in KiCad order', () => {
    const node = design.root.symbolNodes().find((n) => n.children('property').some((p) => p.argText(1) === 'R1'))!;
    expect(messageFields(node, ctx).map((f) => f[0]).slice(0, 5)).toEqual(['Reference', 'Value', 'Name', 'Library', 'Footprint']);
  });

  it('names the connection of a wire', () => {
    const wire = design.root.children('wire')[0]!;
    const fields = messageFields(wire, ctx);
    expect(fields.map((f) => f[0])).toEqual(['Line Type', 'Line Style', 'Connection Name', 'Resolved Netclass']);
    expect(fields[2]![1]).not.toBe('');
  });
});
