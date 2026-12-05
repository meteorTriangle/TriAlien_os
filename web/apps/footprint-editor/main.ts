// 封裝編輯器（Phase 14）：2D 焊盤／圖形／Courtyard 檢視與編輯、IPC-7351 封裝精靈、封裝檢查器、3D 模型管理與 @webos/model3d 預覽。
import '@webos/kicad-ui/style.css';
import './style.css';
import { FootprintDoc, type FootprintShape } from '@webos/eda-core';
import { checkFootprint, generateCourtyard, wizardChip } from '@webos/fp-editor';
import {
  ActionManager,
  ChoiceCtrl,
  Dock,
  FPEDIT_MENUS,
  FPEDIT_MENU_ACTIONS,
  FPEDIT_SCOPES,
  FPEDIT_TOOLBAR,
  KICAD10_HOTKEYS,
  KiDialog,
  MenuBar,
  PropertyGrid,
  TextCtrl,
  Toolbar,
  fileDialog,
  formGrid,
  fpeditIncludes,
  implementHotkeyDialogs,
  kdLabel,
  kicadLengthFormat,
  type FileFilter,
} from '@webos/kicad-ui';
import { Viewer3D } from '@webos/model3d';
import { clear, h } from '../../src/dom';
import { errorText } from '../../src/lib/errors';
import { baseName, parentOf } from '../../src/lib/paths';
import { WebOS } from '../../src/sdk/client';
import { openUserSettings } from '../shared/user-settings';

const MOD_FILTER: FileFilter = { label: 'KiCad Footprint (*.kicad_mod)', patterns: ['*.kicad_mod'] };

const webos = new WebOS();
const app = document.getElementById('app')!;

let doc: FootprintDoc = wizardChip('0603');
let filePath = '';
let scale = 35; // px per mm
let pan = { x: 0, y: 0 };
let dialogOpen = false;
let viewer3d: Viewer3D | null = null;

const canvas = h('canvas', { class: 'fp-canvas', tabindex: 0 });
const ctx = canvas.getContext('2d')!;
const statusMsg = h('span', { class: 'grow' }, '');
const statusZoom = h('span', { class: 'muted' }, '');
const propGrid = new PropertyGrid(kicadLengthFormat(() => 'mm'));

function setStatus(t: string, err = false): void {
  statusMsg.textContent = t;
  statusMsg.classList.toggle('error', err);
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
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, w, hPx);

  const cx = w / 2 + pan.x * dpr;
  const cy = hPx / 2 + pan.y * dpr;
  const s = scale * dpr;
  ctx.translate(cx, cy);

  // 原點十字
  ctx.strokeStyle = '#3d4654';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-w, 0);
  ctx.lineTo(w, 0);
  ctx.moveTo(0, -hPx);
  ctx.lineTo(0, hPx);
  ctx.stroke();

  const shape: FootprintShape = doc.shape();
  // 圖形
  for (const g of shape.graphics) {
    ctx.strokeStyle = g.layer.includes('CrtYd') ? '#9aa6b2' : g.layer.includes('Silk') ? '#e5c07b' : '#56b6c2';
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
    }
  }
  // 焊盤
  for (const p of shape.pads) {
    ctx.fillStyle = p.type === 'thru_hole' ? '#c89b3c' : '#d14b4b';
    const px = p.at.x * s;
    const py = p.at.y * s;
    const pw = p.size.x * s;
    const ph = p.size.y * s;
    if (p.shape === 'circle') {
      ctx.beginPath();
      ctx.arc(px, py, pw / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(px - pw / 2, py - ph / 2, pw, ph);
    }
    if (p.drill && p.drill.x > 0) {
      ctx.fillStyle = '#14171c';
      ctx.beginPath();
      ctx.arc(px, py, (p.drill.x * s) / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.font = `${Math.max(10, Math.min(14, ph * 0.45))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.number, px, py);
  }
  statusZoom.textContent = `Scale ${scale.toFixed(1)} px/mm`;
}

function refreshProps(): void {
  const s = doc.shape();
  propGrid.show('Footprint', [
    {
      name: 'Footprint',
      rows: [
        { name: 'Name', type: 'text', value: s.name, readOnly: true },
        { name: 'Pads', type: 'int', value: s.pads.length, readOnly: true },
        { name: '3D Models', type: 'int', value: s.models.length, readOnly: true },
      ],
    },
  ]);
}

async function openWizard(): Promise<void> {
  dialogOpen = true;
  try {
    const d = new KiDialog({ title: 'Footprint Wizard (IPC-7351)', ok: 'Generate', cancel: 'Cancel' });
    const preset = new ChoiceCtrl(d, ['0402', '0603', '0805', '1206', '2512'], '0603');
    const nameCtrl = new TextCtrl(d, '');
    d.body.append(formGrid('auto 1fr', kdLabel('Chip Preset:'), preset.el, kdLabel('Custom Name:'), nameCtrl.el));
    if (!(await d.show())) return;
    doc = wizardChip(preset.value ?? '0603', nameCtrl.value?.trim() ? { name: nameCtrl.value.trim() } : undefined);
    refreshProps();
    draw();
    setStatus(`已產生封裝 ${doc.name}`);
  } finally {
    dialogOpen = false;
  }
}

async function open3DViewer(): Promise<void> {
  dialogOpen = true;
  const host = h('div', { class: 'fp-3d' });
  try {
    const d = new KiDialog({ title: `3D Viewer — ${doc.name}`, ok: 'Close', cancel: false });
    d.body.append(host);
    const showPromise = d.show();
    viewer3d = new Viewer3D(host);
    const s = doc.shape();
    setStatus(`3D 檢視器已開啟（${s.models.length} 個模型參考）`);
    await showPromise;
  } finally {
    viewer3d?.dispose();
    viewer3d = null;
    clear(host);
    dialogOpen = false;
  }
}

async function saveFootprint(saveAs = false): Promise<void> {
  let target = filePath;
  if (!target || saveAs) {
    dialogOpen = true;
    try {
      const picked = await fileDialog({
        title: 'Save Footprint As',
        mode: 'save',
        fs: webos.fs,
        dir: target ? parentOf(target) : 'user:/',
        name: `${doc.name || 'footprint'}.kicad_mod`,
        filters: [MOD_FILTER],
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
    scopes: FPEDIT_SCOPES,
    include: fpeditIncludes,
    settings,
    blocked: () => dialogOpen,
    onUnsupported: (id) => setStatus(`${id}：尚未支援`),
  });
  const menubar = new MenuBar(FPEDIT_MENUS, actions, FPEDIT_MENU_ACTIONS);
  const toolbar = new Toolbar(FPEDIT_TOOLBAR, actions, 'horizontal');
  const dock = new Dock('footprint-editor.dock', [
    { id: 'properties', title: 'Properties', el: propGrid.el, side: 'left', visible: true },
  ]);

  const a = (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void actions.implement(id, { run, enabled, checked });
  a('pcbnew.ModuleEditor.newFootprint', () => void openWizard());
  a('pcbnew.ModuleEditor.createFootprint', () => void openWizard());
  a('common.Control.save', () => void saveFootprint(false));
  a('common.Control.saveAs', () => void saveFootprint(true));
  a('common.Control.close', () => void webos.close());
  a('common.Control.zoomInCenter', () => { scale *= 1.25; draw(); });
  a('common.Control.zoomOutCenter', () => { scale /= 1.25; draw(); });
  a('common.Control.zoomFitScreen', () => { scale = 35; pan = { x: 0, y: 0 }; draw(); });
  a('common.Control.zoomRedraw', draw);
  a('common.Control.showProperties', () => dock.toggle('properties'), undefined, () => dock.isVisible('properties'));
  a('common.Control.show3DViewer', () => void open3DViewer());
  a('pcbnew.ModuleEditor.checkFootprint', () => {
    const issues = checkFootprint(doc);
    setStatus(issues.length === 0 ? 'Footprint Checker：無問題' : `Footprint Checker：${issues.map((i) => i.message).join(' | ')}`, issues.length > 0);
  });
  a('pcbnew.PadTool.placePad', () => {
    const n = doc.padNodes().length + 1;
    doc.addPad({ number: String(n), type: 'smd', shape: 'roundrect', at: { x: n * 1.2, y: 0 }, size: { x: 0.8, y: 0.9 }, roundrectRatio: 0.25 });
    generateCourtyard(doc, 0.25);
    refreshProps();
    draw();
  });

  implementHotkeyDialogs(actions, {
    editor: 'Schematic Editor',
    settings,
    menus: FPEDIT_MENUS,
    menuActions: FPEDIT_MENU_ACTIONS,
    notify: (t) => setStatus(t),
    onClose: () => canvas.focus(),
  });
  actions.attach(window);

  app.append(
    menubar.el,
    toolbar.el,
    h('div', { class: 'kui-workspace' }, dock.left, h('div', { class: 'fp-stage' }, canvas), dock.right),
    h('div', { class: 'statusbar' }, statusMsg, statusZoom),
  );
  window.addEventListener('resize', draw);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    scale *= e.deltaY < 0 ? 1.15 : 1 / 1.15;
    draw();
  }, { passive: false });

  const args = await webos.args().catch(() => ({}) as Record<string, string>);
  if (args.path) {
    try {
      const raw = await webos.fs.readText(args.path);
      doc = FootprintDoc.parse(raw);
      filePath = args.path;
    } catch (e) {
      setStatus(`無法開啟：${errorText(e)}`, true);
    }
  }
  refreshProps();
  draw();
}

main().catch((e: unknown) => {
  clear(app);
  app.append(h('div', { class: 'empty error' }, `封裝編輯器錯誤：${errorText(e)}`));
});
