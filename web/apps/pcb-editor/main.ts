// PCB 編輯器核心（Phase 15）：KiCad 10 選單列／工具列、Appearance（層／透明度／翻面）、Net Inspector、
// 手動單線／過孔放置、DRC 執行與建議修正、Board Setup 與 @webos/model3d 3D 預覽。
import '@webos/kicad-ui/style.css';
import './style.css';
import { BoardDoc, type BoardShape } from '@webos/eda-core';
import {
  DEFAULT_CONSTRAINTS,
  defaultStackup,
  fillAllZones,
  inspectNets,
  routeCorner,
  routeDiffPair,
  runBoardDrc,
  summarizeZones,
  type FilledZoneResult,
} from '@webos/pcb-core';
import {
  ActionManager,
  Dock,
  KICAD10_HOTKEYS,
  KiDialog,
  MenuBar,
  PCBNEW_MENUS,
  PCBNEW_MENU_ACTIONS,
  PCBNEW_SCOPES,
  PCBNEW_TOOLBAR,
  PropertyGrid,
  Toolbar,
  UnitCtrl,
  fileDialog,
  formGrid,
  implementHotkeyDialogs,
  kdLabel,
  kicadLengthFormat,
  pcbnewIncludes,
  type FileFilter,
} from '@webos/kicad-ui';
import { Viewer3D } from '@webos/model3d';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { openUserSettings } from '../shared/user-settings';

const PCB_FILTER: FileFilter = { label: 'KiCad PCB (*.kicad_pcb)', patterns: ['*.kicad_pcb'] };
const LAYER_COLORS: Record<string, string> = {
  'F.Cu': '#c83434',
  'B.Cu': '#3465c8',
  'Edge.Cuts': '#e5c07b',
  'F.SilkS': '#56b6c2',
  'B.SilkS': '#c678dd',
  'F.CrtYd': '#9aa6b2',
};

const webos = new WebOS();
const app = document.getElementById('app')!;

let doc: BoardDoc = BoardDoc.create({ copperLayers: 2 });
let filePath = '';
let scale = 12;
let pan = { x: 0, y: 0 };
let activeLayer = 'F.Cu';
let layerAlpha = 1.0;
let flipView = false;
let highContrast = false;
let tool: 'select' | 'track' | 'diffpair' | 'via' = 'select';
let postureAFirst = true;
let trackStart: { x: number; y: number } | null = null;
let dialogOpen = false;
let constraints = { ...DEFAULT_CONSTRAINTS };
let filledCache: FilledZoneResult[] = [];

const hiddenLayers = new Set<string>();
const canvas = h('canvas', { class: 'pcb-canvas', tabindex: 0 });
const ctx = canvas.getContext('2d')!;
const statusMsg = h('span', { class: 'grow' }, '');
const statusZoom = h('span', { class: 'muted' }, '');
const statusLayer = h('span', { class: 'muted' }, activeLayer);
const appearanceEl = h('div', { class: 'pcb-panel-list' });
const netEl = h('div', { class: 'pcb-panel-list' });
const propGrid = new PropertyGrid(kicadLengthFormat(() => 'mm'));

function setStatus(t: string, err = false): void {
  statusMsg.textContent = t;
  statusMsg.classList.toggle('error', err);
}

function worldOf(ev: PointerEvent | WheelEvent): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  const sx = ev.clientX - r.left - r.width / 2 - pan.x;
  const sy = ev.clientY - r.top - r.height / 2 - pan.y;
  return { x: (flipView ? -sx : sx) / scale, y: sy / scale };
}

function boardBounds(board: BoardShape): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expand = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  if (Number.isFinite(board.bbox.minX) && board.bbox.maxX > board.bbox.minX) {
    return board.bbox;
  }
  for (const fp of board.footprints) expand(fp.at.x, fp.at.y);
  for (const tr of board.tracks) {
    expand(tr.start.x, tr.start.y);
    expand(tr.end.x, tr.end.y);
  }
  for (const v of board.vias) expand(v.at.x, v.at.y);
  for (const z of board.zones) for (const p of z.outline) expand(p.x, p.y);
  for (const g of board.graphics) {
    if (g.kind === 'line' || g.kind === 'rect') {
      expand(g.start.x, g.start.y);
      expand(g.end.x, g.end.y);
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

function fitBoard(): void {
  const r = canvas.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return;
  const b = boardBounds(doc.shape());
  if (!b) {
    scale = 12;
    pan = { x: 0, y: 0 };
    return;
  }
  const bw = Math.max(5, b.maxX - b.minX);
  const bh = Math.max(5, b.maxY - b.minY);
  scale = Math.min((r.width * 0.85) / bw, (r.height * 0.85) / bh);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  pan = { x: (flipView ? cx : -cx) * scale, y: -cy * scale };
}

function drawGraphic(g: BoardShape['graphics'][number], s: number, op: number): void {
  if (op <= 0) return;
  ctx.globalAlpha = op;
  ctx.strokeStyle = LAYER_COLORS[g.layer] ?? (g.layer.includes('Silk') ? '#56b6c2' : g.layer.includes('CrtYd') ? '#9aa6b2' : '#e5c07b');
  ctx.lineWidth = Math.max(1, (g.stroke.width || 0.1) * s);
  if (g.kind === 'line') {
    ctx.beginPath();
    ctx.moveTo(g.start.x * s, g.start.y * s);
    ctx.lineTo(g.end.x * s, g.end.y * s);
    ctx.stroke();
  } else if (g.kind === 'rect') {
    ctx.strokeRect(g.start.x * s, g.start.y * s, (g.end.x - g.start.x) * s, (g.end.y - g.start.y) * s);
  } else if (g.kind === 'circle') {
    const rad = Math.hypot(g.end.x - g.center.x, g.end.y - g.center.y) * s;
    ctx.beginPath();
    ctx.arc(g.center.x * s, g.center.y * s, rad, 0, Math.PI * 2);
    ctx.stroke();
  } else if (g.kind === 'poly' && g.pts.length > 1) {
    ctx.beginPath();
    g.pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x * s, p.y * s) : ctx.lineTo(p.x * s, p.y * s)));
    ctx.closePath();
    ctx.stroke();
  }
}

function draw(): void {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width * dpr));
  const hPx = Math.max(1, Math.round(r.height * dpr));
  if (canvas.width !== w || canvas.height !== hPx) {
    canvas.width = w;
    canvas.height = hPx;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#101216';
  ctx.fillRect(0, 0, w, hPx);

  const cx = w / 2 + pan.x * dpr;
  const cy = hPx / 2 + pan.y * dpr;
  const s = scale * dpr;
  ctx.translate(cx, cy);
  if (flipView) ctx.scale(-1, 1);

  const board: BoardShape = doc.shape();
  const layerOpacity = (layer: string): number => {
    if (hiddenLayers.has(layer)) return 0;
    if (highContrast && layer !== activeLayer && !layer.includes('Edge')) return 0.2 * layerAlpha;
    return layerAlpha;
  };

  // 1. 覆銅區
  for (let zi = 0; zi < board.zones.length; zi++) {
    const z = board.zones[zi]!;
    const l = z.layers[0] ?? 'F.Cu';
    const op = layerOpacity(l);
    if (op <= 0) continue;
    ctx.globalAlpha = op * 0.35;
    ctx.fillStyle = LAYER_COLORS[l] ?? '#c83434';
    ctx.strokeStyle = LAYER_COLORS[l] ?? '#c83434';
    ctx.lineWidth = Math.max(1, 0.1 * s);
    ctx.beginPath();
    z.outline.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x * s, p.y * s) : ctx.lineTo(p.x * s, p.y * s)));
    ctx.closePath();
    ctx.stroke();
    const dynPolys = filledCache.filter((f) => f.zoneIndex === zi && f.layer === l).flatMap((f) => f.polygons);
    const toDraw = dynPolys.length > 0 ? dynPolys : z.filled.map((fp) => fp.pts);
    for (const pts of toDraw) {
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x * s, p.y * s) : ctx.lineTo(p.x * s, p.y * s)));
      ctx.closePath();
      ctx.fill();
    }
  }

  // 2. 板上獨立圖形（Edge.Cuts 等）
  for (const g of board.graphics) {
    drawGraphic(g, s, layerOpacity(g.layer));
  }

  // 3. 走線
  ctx.lineCap = 'round';
  for (const tr of board.tracks) {
    const op = layerOpacity(tr.layer);
    if (op <= 0) continue;
    ctx.globalAlpha = op;
    ctx.strokeStyle = LAYER_COLORS[tr.layer] ?? '#c83434';
    ctx.lineWidth = Math.max(1, tr.width * s);
    ctx.beginPath();
    ctx.moveTo(tr.start.x * s, tr.start.y * s);
    ctx.lineTo(tr.end.x * s, tr.end.y * s);
    ctx.stroke();
  }

  // 4. 封裝圖形與焊盤
  for (const fp of board.footprints) {
    ctx.save();
    ctx.translate(fp.at.x * s, fp.at.y * s);
    if (fp.angle) ctx.rotate((-fp.angle * Math.PI) / 180);
    for (const g of fp.shape.graphics) {
      drawGraphic(g, s, layerOpacity(g.layer));
    }
    for (const pp of fp.pads) {
      const l = pp.pad.layers[0] ?? 'F.Cu';
      const op = layerOpacity(l);
      if (op <= 0) continue;
      ctx.globalAlpha = op;
      ctx.fillStyle = pp.pad.type === 'thru_hole' ? '#c89b3c' : LAYER_COLORS[l] ?? '#d14b4b';
      const px = pp.pad.at.x * s;
      const py = pp.pad.at.y * s;
      const pw = pp.pad.size.x * s;
      const ph = pp.pad.size.y * s;
      ctx.save();
      ctx.translate(px, py);
      const padRelAngle = pp.pad.angle - fp.angle;
      if (padRelAngle) ctx.rotate((-padRelAngle * Math.PI) / 180);
      if (pp.pad.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, pw / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      }
      if (pp.pad.drill && pp.pad.drill.x > 0) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#101216';
        ctx.beginPath();
        ctx.arc(0, 0, (pp.pad.drill.x * s) / 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  // 5. 過孔
  ctx.globalAlpha = 1;
  for (const v of board.vias) {
    ctx.fillStyle = '#c89b3c';
    ctx.beginPath();
    ctx.arc(v.at.x * s, v.at.y * s, (v.size * s) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#101216';
    ctx.beginPath();
    ctx.arc(v.at.x * s, v.at.y * s, (v.drill * s) / 2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalAlpha = 1;
  statusZoom.textContent = `Scale ${scale.toFixed(1)} px/mm`;
  statusLayer.textContent = activeLayer;
}

function refreshPanels(): void {
  const board = doc.shape();
  propGrid.show('Board', [
    {
      name: 'Board',
      rows: [
        { name: 'Footprints', type: 'int', value: board.footprints.length, readOnly: true },
        { name: 'Tracks', type: 'int', value: board.tracks.length, readOnly: true },
        { name: 'Vias', type: 'int', value: board.vias.length, readOnly: true },
        { name: 'Zones', type: 'int', value: summarizeZones(board).length, readOnly: true },
      ],
    },
  ]);

  clear(appearanceEl);
  for (const l of board.layers) {
    const cb = h('input', {
      type: 'checkbox',
      checked: !hiddenLayers.has(l.name),
      onchange: () => {
        if (cb.checked) hiddenLayers.delete(l.name);
        else hiddenLayers.add(l.name);
        draw();
      },
    });
    const swatch = h('span', { class: 'pcb-swatch' });
    swatch.style.background = LAYER_COLORS[l.name] ?? '#888';
    const row = h(
      'div',
      {
        class: `pcb-layer-row${l.name === activeLayer ? ' active' : ''}`,
        onclick: () => {
          activeLayer = l.name;
          refreshPanels();
          draw();
        },
      },
      cb,
      swatch,
      h('span', {}, l.name),
    );
    appearanceEl.append(row);
  }

  clear(netEl);
  for (const ns of inspectNets(board)) {
    netEl.append(
      h('div', { class: 'pcb-layer-row' }, h('span', { class: 'grow' }, ns.name || '(unconnected)'), h('span', { class: 'muted' }, `${ns.padCount}p ${ns.trackLengthMm.toFixed(1)}mm`)),
    );
  }
}

async function openBoardSetup(): Promise<void> {
  dialogOpen = true;
  try {
    const d = new KiDialog({ title: 'Board Setup', ok: 'OK', cancel: 'Cancel' });
    const clr = new UnitCtrl(d, constraints.minClearanceMm);
    const trk = new UnitCtrl(d, constraints.minTrackWidthMm);
    const via = new UnitCtrl(d, constraints.minViaDiaMm);
    const drl = new UnitCtrl(d, constraints.minViaDrillMm);
    const stack = defaultStackup(doc.shape().copperLayers.length, doc.shape().thickness || 1.6);
    d.body.append(
      formGrid(
        'auto 1fr',
        kdLabel('Min Clearance:'), clr.el,
        kdLabel('Min Track Width:'), trk.el,
        kdLabel('Min Via Diameter:'), via.el,
        kdLabel('Min Via Drill:'), drl.el,
        kdLabel('Stackup Layers:'), h('span', { class: 'muted' }, `${stack.length} layers (${doc.shape().copperLayers.join(', ')})`),
      ),
    );
    if (!(await d.show())) return;
    constraints = {
      ...constraints,
      minClearanceMm: clr.value ?? constraints.minClearanceMm,
      minTrackWidthMm: trk.value ?? constraints.minTrackWidthMm,
      minViaDiaMm: via.value ?? constraints.minViaDiaMm,
      minViaDrillMm: drl.value ?? constraints.minViaDrillMm,
    };
    setStatus('已更新 Board Setup 設計規則');
  } finally {
    dialogOpen = false;
  }
}

async function open3DViewer(): Promise<void> {
  dialogOpen = true;
  const host = h('div', { class: 'pcb-3d' });
  let viewer: Viewer3D | null = null;
  try {
    const d = new KiDialog({ title: '3D Viewer', ok: 'Close', cancel: false });
    d.body.append(host);
    const p = d.show();
    viewer = new Viewer3D(host);
    await p;
  } finally {
    viewer?.dispose();
    clear(host);
    dialogOpen = false;
  }
}

async function saveBoard(saveAs = false): Promise<void> {
  let target = filePath;
  if (!target || saveAs) {
    dialogOpen = true;
    try {
      const picked = await fileDialog({
        title: 'Save Board As',
        mode: 'save',
        fs: webos.fs,
        dir: target ? parentOf(target) : 'user:/',
        name: 'board.kicad_pcb',
        filters: [PCB_FILTER],
        places: [{ label: 'Home', path: 'user:/' }],
      });
      if (!picked) return;
      target = picked;
    } finally {
      dialogOpen = false;
    }
  }
  await webos.fs.write(target, doc.serialize(), true);
  filePath = target;
  setStatus(`已儲存 ${baseName(target)}`);
}

async function main(): Promise<void> {
  const settings = await openUserSettings(webos);
  const actions = new ActionManager({
    hotkeys: KICAD10_HOTKEYS,
    scopes: PCBNEW_SCOPES,
    include: pcbnewIncludes,
    settings,
    blocked: () => dialogOpen,
    onUnsupported: (id) => setStatus(`${id}：尚未支援`),
  });
  const menubar = new MenuBar(PCBNEW_MENUS, actions, PCBNEW_MENU_ACTIONS);
  const toolbar = new Toolbar(PCBNEW_TOOLBAR, actions, 'horizontal');
  const dock = new Dock('pcb-editor.dock', [
    { id: 'properties', title: 'Properties', el: propGrid.el, side: 'left', visible: true },
    { id: 'appearance', title: 'Appearance', el: appearanceEl, side: 'right', visible: true },
    { id: 'nets', title: 'Net Inspector', el: netEl, side: 'right', visible: false },
  ]);

  const a = (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void actions.implement(id, { run, enabled, checked });
  a('common.Control.save', () => void saveBoard(false));
  a('common.Control.saveAs', () => void saveBoard(true));
  a('common.Control.quit', () => void webos.close());
  a('pcbnew.EditorControl.boardSetup', () => void openBoardSetup());
  a('common.Control.zoomInCenter', () => { scale *= 1.25; draw(); });
  a('common.Control.zoomOutCenter', () => { scale /= 1.25; draw(); });
  a('common.Control.zoomFitScreen', () => { fitBoard(); draw(); });
  a('common.Control.zoomFitObjects', () => { fitBoard(); draw(); });
  a('common.Control.zoomRedraw', draw);
  a('common.Control.showProperties', () => dock.toggle('properties'), undefined, () => dock.isVisible('properties'));
  a('pcbnew.Control.showLayersManager', () => dock.toggle('appearance'), undefined, () => dock.isVisible('appearance'));
  a('pcbnew.Control.showNetInspector', () => dock.toggle('nets'), undefined, () => dock.isVisible('nets'));
  a('common.Control.show3DViewer', () => void open3DViewer());
  a('common.Control.highContrastMode', () => { highContrast = !highContrast; draw(); }, undefined, () => highContrast);
  a('pcbnew.Control.layerAlphaDec', () => { layerAlpha = Math.max(0.2, layerAlpha - 0.15); draw(); });
  a('pcbnew.Control.layerAlphaInc', () => { layerAlpha = Math.min(1.0, layerAlpha + 0.15); draw(); });
  a('pcbnew.Control.flipBoard', () => { flipView = !flipView; draw(); }, undefined, () => flipView);
  a('pcbnew.InteractiveRouter.SingleTrack', () => {
    tool = tool === 'track' ? 'select' : 'track';
    trackStart = null;
    setStatus(tool === 'track' ? 'Route Single Track：點選起點與終點（/ 切換姿態，Esc 取消）' : '');
  }, undefined, () => tool === 'track');
  a('pcbnew.InteractiveRouter.DiffPair', () => {
    tool = tool === 'diffpair' ? 'select' : 'diffpair';
    trackStart = null;
    setStatus(tool === 'diffpair' ? 'Route Differential Pair：點選起點與終點（/ 切換姿態，Esc 取消）' : '');
  }, undefined, () => tool === 'diffpair');
  a('pcbnew.InteractiveDrawing.via', () => {
    tool = tool === 'via' ? 'select' : 'via';
    setStatus(tool === 'via' ? 'Place Via：點選放置過孔（Esc 取消）' : '');
  }, undefined, () => tool === 'via');
  a('pcbnew.DRCTool.runDRC', () => {
    const v = runBoardDrc(doc.shape(), constraints);
    setStatus(v.length === 0 ? 'DRC：0 個違規' : `DRC：${v.length} 個違規（${v[0]!.message}）`, v.length > 0);
  });
  a('pcbnew.ZoneFiller.zoneFillAll', () => {
    void fillAllZones(doc.shape(), { clearanceMm: constraints.minClearanceMm }).then((res) => {
      filledCache = res;
      draw();
      setStatus(`已填充 ${res.length} 個覆銅區`);
    });
  });
  a('pcbnew.ZoneFiller.zoneUnfillAll', () => {
    filledCache = [];
    draw();
    setStatus('已清除所有覆銅填充');
  });
  a('common.Interactive.cancel', () => {
    tool = 'select';
    trackStart = null;
    setStatus('');
  });

  implementHotkeyDialogs(actions, {
    editor: 'Schematic Editor',
    settings,
    menus: PCBNEW_MENUS,
    menuActions: PCBNEW_MENU_ACTIONS,
    notify: (t) => setStatus(t),
    onClose: () => canvas.focus(),
  });
  actions.attach(window);

  app.append(
    menubar.el,
    toolbar.el,
    h('div', { class: 'kui-workspace' }, dock.left, h('div', { class: 'pcb-stage' }, canvas), dock.right),
    h('div', { class: 'statusbar' }, statusMsg, statusLayer, statusZoom),
  );
  window.addEventListener('resize', draw);
  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && (tool === 'track' || tool === 'diffpair')) {
      postureAFirst = !postureAFirst;
      setStatus(`切換佈線姿態：${postureAFirst ? '先直後斜' : '先斜後直'}`);
    }
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  let panDrag: { x: number; y: number } | null = null;
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left - r.width / 2;
    const my = e.clientY - r.top - r.height / 2;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    pan.x = mx - (mx - pan.x) * factor;
    pan.y = my - (my - pan.y) * factor;
    scale *= factor;
    draw();
  }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 1 || e.button === 2) {
      panDrag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const w = worldOf(e);
    if (tool === 'via') {
      doc.addVia({ at: w, size: constraints.minViaDiaMm, drill: constraints.minViaDrillMm });
      refreshPanels();
      draw();
    } else if (tool === 'track' || tool === 'diffpair') {
      if (!trackStart) trackStart = w;
      else {
        if (tool === 'track') {
          const pts = routeCorner(trackStart, w, '45', postureAFirst).points;
          for (let i = 1; i < pts.length; i++) {
            doc.addSegment({ start: pts[i - 1]!, end: pts[i]!, width: constraints.minTrackWidthMm, layer: activeLayer });
          }
        } else {
          const dp = routeDiffPair(trackStart, w, constraints.minTrackWidthMm, constraints.minClearanceMm, '45', postureAFirst);
          for (const line of [dp.p, dp.n]) {
            for (let i = 1; i < line.length; i++) {
              doc.addSegment({ start: line[i - 1]!, end: line[i]!, width: constraints.minTrackWidthMm, layer: activeLayer });
            }
          }
        }
        trackStart = w;
        refreshPanels();
        draw();
      }
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!panDrag) return;
    pan.x += e.clientX - panDrag.x;
    pan.y += e.clientY - panDrag.y;
    panDrag = { x: e.clientX, y: e.clientY };
    draw();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (panDrag) {
      panDrag = null;
      canvas.releasePointerCapture(e.pointerId);
    }
  });

  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  if (args.path) {
    try {
      doc = BoardDoc.parse(await webos.fs.readText(args.path));
      filePath = args.path;
    } catch (e) {
      setStatus(`無法開啟：${errorText(e)}`, true);
    }
  }
  refreshPanels();
  fitBoard();
  draw();
  requestAnimationFrame(() => {
    fitBoard();
    draw();
  });
}

main().catch((e: unknown) => {
  clear(app);
  app.append(h('div', { class: 'empty error' }, `PCB 編輯器錯誤：${errorText(e)}`));
});
