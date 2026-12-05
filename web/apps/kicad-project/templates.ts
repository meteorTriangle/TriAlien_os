// KiCad 專案範本：產生可被 KiCad 10 與本系統開啟的 .kicad_pro / .kicad_sch / .kicad_pcb / .kicad_prl。
import { defaultPrl, serializePrl } from './prl';

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  layers: 2 | 4;
}

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  { id: 'empty', name: 'Empty Project (2-Layer)', description: '空白雙層板專案（含原理圖與 PCB）', layers: 2 },
  { id: 'four-layer', name: '4-Layer Board Project', description: '四層板專案（F.Cu / In1.Cu / In2.Cu / B.Cu）', layers: 4 },
];

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return '00000000-0000-4000-8000-' + Math.random().toString(16).slice(2, 14).padEnd(12, '0');
}

export function generateProjectFiles(projectName: string, templateId = 'empty'): Record<string, string> {
  const tpl = PROJECT_TEMPLATES.find((t) => t.id === templateId) ?? PROJECT_TEMPLATES[0];
  const schUuid = uuid();
  const pro = {
    board: {
      design_settings: {
        defaults: { board_outline_line_width: 0.05, copper_line_width: 0.2 },
      },
    },
    meta: { filename: `${projectName}.kicad_pro`, version: 3 },
    schematic: { drawing: { default_line_thickness: 6 } },
  };
  const sch = [
    '(kicad_sch',
    '  (version 20250114)',
    '  (generator "eeschema")',
    '  (generator_version "10.0")',
    `  (uuid "${schUuid}")`,
    '  (paper "A4")',
    '  (lib_symbols)',
    '  (sheet_instances',
    `    (path "/" (page "1"))`,
    '  )',
    ')',
    '',
  ].join('\n');

  const innerLayers =
    tpl.layers === 4
      ? ['    (1 "In1.Cu" signal)', '    (2 "In2.Cu" signal)']
      : [];
  const pcb = [
    '(kicad_pcb',
    '  (version 20241229)',
    '  (generator "pcbnew")',
    '  (generator_version "10.0")',
    '  (general (thickness 1.6))',
    '  (paper "A4")',
    '  (layers',
    '    (0 "F.Cu" signal)',
    ...innerLayers,
    '    (31 "B.Cu" signal)',
    '    (36 "B.SilkS" user "B.Silkscreen")',
    '    (37 "F.SilkS" user "F.Silkscreen")',
    '    (44 "Edge.Cuts" user)',
    '  )',
    '  (net 0 "")',
    ')',
    '',
  ].join('\n');

  return {
    [`${projectName}.kicad_pro`]: `${JSON.stringify(pro, null, 2)}\n`,
    [`${projectName}.kicad_sch`]: sch,
    [`${projectName}.kicad_pcb`]: pcb,
    [`${projectName}.kicad_prl`]: serializePrl(defaultPrl(`${projectName}.kicad_prl`)),
  };
}
