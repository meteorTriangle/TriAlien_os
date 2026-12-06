// 原理圖與符號編輯器的 Display Options／Editing Options 頁面描述（欄位、預設值照 KiCad 10.0.8 的錄製）。
// `disabled` 標示 WebOS 沒有對應功能的選項（控制項停用、提示原因）；做出對應功能後移除該欄位。
import type { FieldSpec, FormSpec, SectionSpec } from './form-page';

const NEEDS_PCB = 'Needs the PCB editor (Phase 15).';
const NEEDS_SIM = 'Needs the simulator (Phase 13C).';

/** Grid Display＋Cursor 兩個區段（兩個編輯器相同）。 */
const GRID_DISPLAY: SectionSpec[] = [
  {
    title: 'Grid Display',
    fields: [
      { kind: 'radio', key: 'gridStyle', label: 'Style:', inline: true, default: 'dots', options: [{ value: 'dots', label: 'Dots' }, { value: 'lines', label: 'Lines' }, { value: 'crosses', label: 'Small crosses' }] },
      { kind: 'select', key: 'gridThickness', label: 'Grid thickness:', default: '1.0', options: Array.from({ length: 20 }, (_, i) => ({ value: ((i + 1) / 2).toFixed(1), label: ((i + 1) / 2).toFixed(1) })) },
      { kind: 'number', key: 'minGridSpacing', label: 'Minimum grid spacing:', unit: 'pixels', default: 10, min: 5, max: 200, int: true },
      { kind: 'select', key: 'snapMode', label: 'Snap to grid:', default: 'always', options: [{ value: 'always', label: 'Always' }, { value: 'shown', label: 'When grid shown' }, { value: 'never', label: 'Never' }] },
    ],
  },
  {
    title: 'Cursor',
    fields: [
      { kind: 'radio', key: 'cursor', label: '', default: 'small', options: [{ value: 'small', label: 'Small crosshairs' }, { value: 'full', label: 'Full window crosshairs' }, { value: '45', label: '45 degree crosshairs' }] },
      { kind: 'check', key: 'alwaysCursor', label: 'Always show crosshairs', default: true },
    ],
  },
];

const check = (key: string, label: string, def: boolean, disabled?: string): FieldSpec => ({ kind: 'check', key, label, default: def, ...(disabled ? { disabled } : {}) });

export const SCH_DISPLAY_SPEC: FormSpec = {
  columns: [
    [
      ...GRID_DISPLAY,
      {
        title: 'Cross-probing',
        fields: [
          check('xprobeSelect', 'Select/highlight objects corresponding to PCB selection', true, NEEDS_PCB),
          check('xprobeCenter', 'Center view on cross-probed items', true, NEEDS_PCB),
          check('xprobeZoom', 'Zoom to fit cross-probed items', true, NEEDS_PCB),
          check('xprobeHighlight', 'Highlight cross-probed nets', true, NEEDS_PCB),
          check('xprobeFlash', 'Flash cross-probed selection', false, NEEDS_PCB),
        ],
      },
    ],
    [
      {
        title: 'Appearance',
        fields: [
          { kind: 'select', key: 'defaultFont', label: 'Default font:', default: 'KiCad Font', options: [{ value: 'KiCad Font', label: 'KiCad Font' }], disabled: 'Font selection needs the stroke font (Phase 12A, licence check pending).' },
          check('hiddenPins', 'Show hidden pins', false),
          check('hiddenFields', 'Show hidden fields', false),
          check('directiveLabels', 'Show directive labels', true),
          check('ercErrors', 'Show ERC errors', true),
          check('ercWarnings', 'Show ERC warnings', true),
          check('ercExclusions', 'Show ERC exclusions', false),
          check('markSim', 'Mark items which are excluded from simulation', true, 'Exclusion markers are not drawn yet.'),
          check('opVoltages', 'Show OP voltages', true, NEEDS_SIM),
          check('opCurrents', 'Show OP currents', true, NEEDS_SIM),
          check('pinAlt', 'Show pin alternate mode indicator icons', true, 'Alternate-mode icons are not drawn yet.'),
          check('pageLimits', 'Show page limits', true),
        ],
      },
      {
        title: 'Selection & Highlighting',
        fields: [
          check('drawChild', 'Draw selected child items', true, 'Child items of a selected symbol are always drawn highlighted.'),
          check('fillSel', 'Fill selected shapes', false),
          { kind: 'number', key: 'selThickness', label: 'Selection thickness:', default: 3, min: 1, max: 10, int: true },
          { kind: 'info', label: '(selection color can be edited in the "Colors" page)' },
          { kind: 'number', key: 'collisionWidth', label: 'Net collision marker width:', default: 4, min: 1, max: 10, int: true, disabled: 'Net collision markers are not drawn yet.' },
          { kind: 'number', key: 'hlThickness', label: 'Highlight thickness:', default: 2, min: 1, max: 10, int: true, disabled: 'Net highlighting is not implemented yet.' },
          check('netclassColors', 'Highlight netclass colors', false, 'Needs netclass colours (Phase 13B).'),
          { kind: 'number', key: 'colorHlThickness', label: 'Color highlight thickness:', default: 15, min: 1, max: 100, int: true, disabled: 'Needs netclass colours (Phase 13B).' },
          { kind: 'number', key: 'colorHlOpacity', label: 'Color highlight opacity:', default: 60, min: 0, max: 100, int: true, disabled: 'Needs netclass colours (Phase 13B).' },
        ],
      },
    ],
  ],
};

export const SYM_DISPLAY_SPEC: FormSpec = {
  columns: [
    GRID_DISPLAY,
    [
      {
        title: 'Appearance',
        fields: [
          check('hiddenPins', 'Show hidden pins', true),
          check('hiddenFields', 'Show hidden fields', true),
          check('electricalType', 'Show pin electrical type', true),
          check('pinAlt', 'Show pin alternate mode indicator icons', true, 'Alternate-mode icons are not drawn yet.'),
        ],
      },
    ],
  ],
};

export const SCH_EDITING_SPEC: FormSpec = {
  columns: [
    [
      {
        title: 'Editing',
        fields: [
          { kind: 'select', key: 'lineMode', label: 'Line drawing mode:', default: '90', options: [{ value: 'free', label: 'Free Angle' }, { value: '90', label: '90 deg Angle' }, { value: '45', label: '45 deg Angle' }] },
          { kind: 'select', key: 'arcMode', label: 'Arc editing mode:', default: 'center', options: [{ value: 'center', label: 'Keep center, adjust radius' }, { value: 'endpoints', label: 'Keep endpoints or direction of starting point' }, { value: 'radius', label: 'Keep center and radius, adjust endpoints' }] },
          check('dragIsDrag', 'Mouse drag performs Drag (G) operation', true),
          check('autoStartWires', 'Automatically start wires on unconnected pins', true),
          check('escClearsHighlight', '<ESC> clears net highlighting', true, 'Net highlighting is not implemented yet.'),
          check('autoAnnotate', 'Automatically annotate symbols', true),
          check('pinSwaps', 'Allow unconstrained pin swaps', false, 'Pin swapping is not implemented yet.'),
        ],
      },
      {
        title: 'Defaults for New Objects',
        fields: [
          { kind: 'color', key: 'sheetBorder', label: 'Sheet border:', default: '' },
          { kind: 'color', key: 'sheetBackground', label: 'Sheet background:', default: '' },
          { kind: 'select', key: 'powerStyle', label: 'Power Symbols:', default: 'default', options: [{ value: 'default', label: 'Default' }, { value: 'global', label: 'Global' }, { value: 'local', label: 'Local' }], disabled: 'Local power symbols are not implemented yet.' },
        ],
      },
      {
        title: 'Left Click Mouse Commands',
        fields: [
          {
            kind: 'info',
            label: 'Left click (and drag) actions depend on 2 modifier keys: Shift and Ctrl',
            rows: [['Long Click', 'Clarify selection from menu'], ['Shift', 'Add item(s) to selection'], ['Ctrl+Shift', 'Remove item(s) from selection']],
          },
        ],
      },
    ],
    [
      {
        title: 'Symbol Field Automatic Placement',
        fields: [
          check('autoplace', 'Automatically place symbol fields', true, 'Field autoplace is not implemented yet.'),
          check('autoplaceJustify', 'Allow field autoplace to change justification', true, 'Field autoplace is not implemented yet.'),
          check('autoplaceAlign', 'Always align autoplaced fields to the 50 mil grid', true, 'Field autoplace is not implemented yet.'),
        ],
      },
      {
        title: 'Repeated Items',
        fields: [
          { kind: 'number', key: 'repeatDx', label: 'Horizontal pitch:', unit: 'mils', default: 0, min: -100000, max: 100000, int: true },
          { kind: 'number', key: 'repeatDy', label: 'Vertical pitch:', unit: 'mils', default: 100, min: -100000, max: 100000, int: true },
          { kind: 'number', key: 'labelIncrement', label: 'Label increment:', default: 1, min: -100, max: 100, int: true },
        ],
      },
      {
        title: 'Dialog Preferences',
        fields: [
          check('footprintPreview', 'Show footprint previews in Symbol Chooser', true, 'Footprint previews need the footprint library (Phase 14).'),
          check('neverRescue', 'Never show Rescue Symbols tool', false, 'The Rescue Symbols tool is not implemented yet.'),
        ],
      },
    ],
  ],
};

export const SYM_EDITING_SPEC: FormSpec = {
  columns: [
    [
      {
        title: 'Defaults for New Objects',
        fields: [
          { kind: 'number', key: 'lineWidth', label: 'Default line width:', unit: 'mils', default: 0, min: 0, max: 1000, int: true },
          { kind: 'info', label: 'Set to 0 to allow symbols to inherit line width properties from schematic' },
          { kind: 'number', key: 'textSize', label: 'Default text size:', unit: 'mils', default: 50, min: 1, max: 1000, int: true },
          { kind: 'number', key: 'pinLength', label: 'Default pin length:', unit: 'mils', default: 100, min: 0, max: 10000, int: true },
          { kind: 'number', key: 'pinNumberSize', label: 'Default pin number size:', unit: 'mils', default: 50, min: 1, max: 1000, int: true },
          { kind: 'number', key: 'pinNameSize', label: 'Default pin name size:', unit: 'mils', default: 50, min: 1, max: 1000, int: true },
        ],
      },
      {
        title: 'Repeated Items',
        fields: [
          { kind: 'number', key: 'pinPitch', label: 'Pitch of repeated pins:', unit: 'mils', default: 100, min: 1, max: 10000, int: true },
          { kind: 'number', key: 'labelIncrement', label: 'Label increment:', default: 1, min: -100, max: 100, int: true },
        ],
      },
    ],
    [
      {
        title: 'General Editing',
        fields: [check('keepPinsAttached', 'Keep pins attached when dragging edges', true)],
      },
    ],
  ],
};
