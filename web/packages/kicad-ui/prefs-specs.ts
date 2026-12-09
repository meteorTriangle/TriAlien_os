// 原理圖與符號編輯器的 Display Options／Editing Options 頁面描述（欄位、預設值照 KiCad 10.0.8 的錄製）。
// `disabled` 標示 WebOS 沒有對應功能的選項（控制項停用、提示原因）；做出對應功能後移除該欄位。
import type { FieldSpec, FormSpec, SectionSpec } from './form-page';

const NEEDS_PCB = 'Needs the PCB editor (Phase 15).';
const NEEDS_SIM = 'Needs the simulator (Phase 13C).';

/** Grid Display＋Cursor 兩個區段（兩個編輯器相同）。 */
const GRID_DISPLAY: SectionSpec[] = [
  {
    title: 'Grid Display',
    aligned: true,
    fields: [
      { kind: 'radio', key: 'gridStyle', label: 'Style:', inline: true, default: 'dots', options: [{ value: 'dots', label: 'Dots' }, { value: 'lines', label: 'Lines' }, { value: 'crosses', label: 'Small crosses' }] },
      { kind: 'select', key: 'gridThickness', label: 'Grid thickness:', unit: 'pixels', default: '1.0', options: Array.from({ length: 20 }, (_, i) => ({ value: ((i + 1) / 2).toFixed(1), label: ((i + 1) / 2).toFixed(1) })) },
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

// ───────────── PCB 編輯器（15-H4） ─────────────
// 欄位、預設值與下拉選項照 KiCad 10.0.8 的錄製（rec-pcb2 pcbprefs-*.txt／png、rec-pcb46 pcbprefs2-*-choices.txt、
// 第一次存的 pcbnew.json）。PCB 編輯器做了對應功能的選項在關閉偏好設定時套用（apps/pcb-editor 的 applyPcbPrefs）。

const NO_XPROBE = 'Cross-probing with the schematic editor is not implemented yet.';

export const PCB_DISPLAY_SPEC: FormSpec = {
  columns: [
    [
      ...GRID_DISPLAY,
      {
        title: 'Pads',
        fields: [check('viaColorPads', 'Use via color for normal through hole padstacks', false, 'Through-hole pads are always drawn in the copper layer colors.')],
      },
      {
        title: 'Clearance Outlines',
        fields: [
          {
            kind: 'select',
            key: 'trackClearance',
            label: 'Tracks:',
            default: 'routingVia',
            options: [
              { value: 'none', label: 'Do not show clearances' },
              { value: 'routing', label: 'Show when routing' },
              { value: 'routingVia', label: 'Show when routing w/ via clearance at end' },
              { value: 'editing', label: 'Show when routing and editing' },
              { value: 'always', label: 'Show always' },
            ],
            disabled: 'Track clearance outlines are not drawn yet.',
          },
          check('padClearance', 'Show pad clearance', true),
        ],
      },
    ],
    [
      {
        title: 'Annotations',
        fields: [
          {
            kind: 'select',
            key: 'netNames',
            label: 'Net names:',
            default: 'both',
            options: [
              { value: 'none', label: 'Do not show' },
              { value: 'pads', label: 'Show on pads' },
              { value: 'tracks', label: 'Show on tracks' },
              { value: 'both', label: 'Show on pads & tracks' },
            ],
          },
          check('padNumbers', 'Show pad numbers', true),
        ],
      },
      {
        title: 'Selection & Highlighting',
        fields: [check('allFields', 'Show all fields when parent footprint is selected', true, 'Footprint fields are always drawn with their footprint’s selection.')],
      },
      {
        title: 'Cross-probing',
        fields: [
          check('xprobeSelect', 'Select/highlight objects corresponding to schematic selection', true, NO_XPROBE),
          check('xprobeCenter', 'Center view on cross-probed items', true, NO_XPROBE),
          check('xprobeZoom', 'Zoom to fit cross-probed items', true, NO_XPROBE),
          check('xprobeHighlight', 'Highlight cross-probed nets', true, NO_XPROBE),
          check('xprobeFlash', 'Flash cross-probed selection', false, NO_XPROBE),
          check('live3d', 'Refresh 3D view automatically', false, 'The 3D viewer is refreshed when it is opened.'),
        ],
      },
    ],
  ],
};

const SNAP_ROUTING = [
  { value: 'never', label: 'Never' },
  { value: 'routing', label: 'When routing tracks' },
  { value: 'always', label: 'Always' },
] as const;
const NO_MAGNET = 'Magnetic snapping is not implemented yet.';

export const PCB_EDITING_SPEC: FormSpec = {
  columns: [
    [
      {
        title: 'Editing Options',
        fields: [
          check('constrain45', 'Constrain actions to H, V, 45 degrees', false, 'Angle constraints are not implemented yet.'),
          { kind: 'number', key: 'rotateStep', label: 'Step for rotate commands:', unit: '°', default: 90, min: 0.1, max: 360 },
          {
            kind: 'select',
            key: 'arcMode',
            label: 'Arc editing mode:',
            stacked: true,
            default: 'center',
            options: [
              { value: 'center', label: 'Keep center, adjust radius' },
              { value: 'endpoints', label: 'Keep endpoints or direction of starting point' },
              { value: 'radius', label: 'Keep center and radius, adjust endpoints' },
            ],
            disabled: 'Arc handles on the board are not implemented yet.',
          },
          {
            kind: 'select',
            key: 'trackDrag',
            label: 'Track mouse-drag mode:',
            stacked: true,
            default: 'drag45',
            options: [
              { value: 'move', label: 'Move' },
              { value: 'drag45', label: 'Drag (45 degree mode)' },
              { value: 'dragFree', label: 'Drag (free angle)' },
            ],
            disabled: 'Dragging tracks with the router is not implemented yet.',
          },
          { kind: 'radio', key: 'flip', label: 'Flip board items:', inline: true, default: 'lr', options: [{ value: 'lr', label: 'Left/right' }, { value: 'tb', label: 'Top/bottom' }] },
          check('freePads', 'Allow free pads', false, 'Pads always move with their footprint.'),
        ],
      },
      {
        title: 'Left Click Mouse Commands',
        fields: [
          {
            kind: 'info',
            label: 'Left click (and drag) actions depend on 2 modifier keys: Shift and Ctrl',
            rows: [
              ['Click:', 'Select item(s)'],
              ['Long Click:', 'Clarify selection from menu'],
              ['Shift:', 'Add item(s) to selection'],
              ['Ctrl+Shift:', 'Remove item(s) from selection'],
            ],
          },
          { kind: 'radio', key: 'ctrlClick', label: 'Ctrl:', side: true, default: 'toggle', options: [{ value: 'toggle', label: 'Toggle selection' }, { value: 'highlight', label: 'Highlight net (for pads/tracks)' }] },
        ],
      },
    ],
    [
      {
        title: 'Magnetic Points',
        aligned: true,
        fields: [
          { kind: 'select', key: 'snapPads', label: 'Snap to pads:', default: 'routing', options: SNAP_ROUTING, disabled: NO_MAGNET },
          { kind: 'select', key: 'snapTracks', label: 'Snap to tracks and vias:', default: 'routing', options: SNAP_ROUTING, disabled: NO_MAGNET },
          { kind: 'select', key: 'snapGraphics', label: 'Snap to graphics:', default: 'always', options: [{ value: 'always', label: 'Always' }, { value: 'never', label: 'Never' }], disabled: NO_MAGNET },
        ],
      },
      {
        title: 'Ratsnest',
        fields: [
          check('ratsnestSelected', 'Always show selected ratsnest', true, 'Ratsnest lines follow the Appearance panel only.'),
          check('ratsnestCurved', 'Show ratsnest with curved lines', false, 'Curved ratsnest lines are not drawn yet.'),
          { kind: 'number', key: 'ratsnestThickness', label: 'Ratsnest line thickness:', default: 0.5, min: 0.5, max: 5, disabled: 'Ratsnest lines are drawn 1 pixel wide.' },
        ],
      },
      {
        title: 'Miscellaneous',
        fields: [
          check('escClearsHighlight', '<ESC> clears net highlighting', true),
          check('pageLimits', 'Show page limits', true),
          check('courtyardCollisions', 'Show courtyard collisions when moving/dragging', true, 'Courtyard collisions are checked by DRC only.'),
          check('autoRefill', 'Automatically refill zones', false, 'Zones are refilled with Edit › Fill All Zones (B).'),
        ],
      },
    ],
  ],
};

export const PCB_ORIGINS_SPEC: FormSpec = {
  columns: [
    [
      {
        title: 'Display Origin',
        fields: [
          {
            kind: 'radio',
            key: 'origin',
            label: '',
            default: 'page',
            options: [
              { value: 'page', label: 'Page origin' },
              { value: 'aux', label: 'Drill/place file origin' },
              { value: 'grid', label: 'Grid origin' },
            ],
          },
        ],
      },
      { title: 'X Axis', fields: [{ kind: 'radio', key: 'xAxis', label: '', default: 'right', options: [{ value: 'right', label: 'Increases right' }, { value: 'left', label: 'Increases left' }] }] },
      { title: 'Y Axis', fields: [{ kind: 'radio', key: 'yAxis', label: '', default: 'down', options: [{ value: 'up', label: 'Increases up' }, { value: 'down', label: 'Increases down' }] }] },
    ],
  ],
};

// ───────────── 封裝編輯器（kicad10/dialogs/preferences/fp-display.txt、fp-origins.txt） ─────────────

const FP_NO_TRACKS = 'The footprint editor has no tracks; track clearance outlines are drawn in the PCB editor only.';

/** 封裝編輯器的 Display Options：Grid Display、Cursor、Pads、Clearance Outlines（Tracks 預設不顯示、Show pad clearance 預設關）。 */
export const FP_DISPLAY_SPEC: FormSpec = {
  columns: [
    [
      ...GRID_DISPLAY,
      {
        title: 'Pads',
        fields: [check('viaColorPads', 'Use via color for normal through hole padstacks', false, 'Through-hole pads are always drawn in the copper layer colors.')],
      },
      {
        title: 'Clearance Outlines',
        fields: [
          {
            kind: 'select',
            key: 'trackClearance',
            label: 'Tracks:',
            default: 'none',
            options: [
              { value: 'none', label: 'Do not show clearances' },
              { value: 'routing', label: 'Show when routing' },
              { value: 'routingVia', label: 'Show when routing w/ via clearance at end' },
              { value: 'editing', label: 'Show when routing and editing' },
              { value: 'always', label: 'Show always' },
            ],
            disabled: FP_NO_TRACKS,
          },
          check('padClearance', 'Show pad clearance', false, 'Pad clearance outlines are not drawn in the footprint editor yet.'),
        ],
      },
    ],
  ],
};

/** 封裝編輯器的 Origins & Axes：只有 X／Y 方向（原點是封裝的錨點，沒有 Display Origin 區段）。 */
export const FP_ORIGINS_SPEC: FormSpec = {
  columns: [
    [
      { title: 'X Axis', fields: [{ kind: 'radio', key: 'xAxis', label: '', default: 'right', options: [{ value: 'right', label: 'Increases right' }, { value: 'left', label: 'Increases left' }] }] },
      { title: 'Y Axis', fields: [{ kind: 'radio', key: 'yAxis', label: '', default: 'down', options: [{ value: 'up', label: 'Increases up' }, { value: 'down', label: 'Increases down' }] }] },
    ],
  ],
};
